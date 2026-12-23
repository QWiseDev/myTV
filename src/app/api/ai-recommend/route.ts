import { NextRequest, NextResponse } from 'next/server';

import { requireAiUser } from '@/lib/ai-agent/access.server';
import { checkAiRateLimit } from '@/lib/ai-agent/rate-limit.server';
import {
  aiCacheDigest,
  chatCompletionsEndpoint,
  modelParameters,
  readAiRequest,
  trimConversation,
  TRUNCATED_NOTICE,
  upstreamHeaders,
} from '@/lib/ai-agent/request.server';
import { toDateKey } from '@/lib/date-utils';
import { db } from '@/lib/db';
import { markRequestScoped } from '@/lib/request-scope';
import { readResponseTextWithLimit, safeFetch } from '@/lib/url-safety';

// 强制动态渲染，避免在构建时预生成
interface OpenAIMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

interface ChatRequest {
  messages: OpenAIMessage[];
}

export async function POST(request: NextRequest) {
  try {
    const access = await requireAiUser(request);
    if (access instanceof Response) return access;

    const { username } = access;

    // 获取配置检查AI功能是否启用
    const adminConfig = access.config;
    const aiConfig = adminConfig.AIRecommendConfig;

    if (!aiConfig?.enabled) {
      return NextResponse.json(
        {
          error: 'AI推荐功能未启用',
        },
        {
          status: 403,
          headers: {
            'Cache-Control':
              'no-store, no-cache, must-revalidate, proxy-revalidate',
            Expires: '0',
            Pragma: 'no-cache',
            'Surrogate-Control': 'no-store',
          },
        },
      );
    }

    // 检查API配置是否完整
    if (!aiConfig.apiKey || !aiConfig.apiUrl) {
      return NextResponse.json(
        {
          error: 'AI推荐功能配置不完整，请联系管理员',
        },
        { status: 500 },
      );
    }

    const body = await readAiRequest<ChatRequest | null>(request);
    if (body instanceof NextResponse) return body;
    if (
      !Array.isArray(body?.messages) ||
      !body.messages.every(
        (m) =>
          m &&
          ['system', 'user', 'assistant'].includes(m.role) &&
          typeof m.content === 'string',
      )
    ) {
      return NextResponse.json(
        { error: 'Invalid messages format' },
        { status: 400 },
      );
    }
    // 与 Agent 接口一致：超长对话截断旧消息，而不是直接拒绝
    const messages = trimConversation(body.messages).map(
      ({ role, content }) => ({ role, content }),
    );
    if (!messages.some((m) => m.role === 'user'))
      return NextResponse.json({ error: '缺少用户消息' }, { status: 400 });
    // 优化缓存策略 - 只对简单的单轮问答进行短时缓存
    let cacheKey: string | null = null;
    let cachedResponse = null;

    // 只有在单轮对话且消息较短时才使用缓存，避免过度缓存复杂对话
    if (
      messages.length === 1 &&
      messages[0].role === 'user' &&
      messages[0].content.length < 50
    ) {
      const questionHash = aiCacheDigest(
        JSON.stringify([username, aiConfig.model, messages[0].content]),
      );
      cacheKey = `ai-recommend-simple-${questionHash}`;
      cachedResponse = await db.getCache(cacheKey);
    }

    if (cachedResponse) {
      return NextResponse.json(cachedResponse);
    }

    // 命中缓存不计数，仅真实调用上游前限流
    const limited = await checkAiRateLimit(username);
    if (limited) return limited;

    // 结合当前日期的结构化推荐系统提示词
    const currentDate = toDateKey();
    const currentYear = new Date().getFullYear();
    const lastYear = currentYear - 1;
    const randomElements = [
      '尝试推荐一些不同类型的作品',
      '可以包含一些经典和新作品的混合推荐',
      '考虑推荐一些口碑很好的作品',
      '可以推荐一些最近讨论度比较高的作品',
    ];
    const randomHint =
      randomElements[Math.floor(Math.random() * randomElements.length)];

    // 获取最后一条用户消息用于分析
    const userMessage = messages[messages.length - 1]?.content || '';

    // 检测用户消息中的YouTube链接
    const detectVideoLinks = (content: string) => {
      const youtubePattern =
        /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/)([a-zA-Z0-9_-]+)/g;
      const matches = [];
      let match;
      while (
        matches.length < 4 &&
        (match = youtubePattern.exec(content)) !== null
      ) {
        matches.push({
          originalUrl: match[0],
          videoId: match[1],
          fullMatch: match[0],
        });
      }
      return matches;
    };

    // 检查是否包含YouTube链接
    const videoLinks = detectVideoLinks(userMessage);
    const hasVideoLinks = videoLinks.length > 0;

    // 获取YouTube配置，判断是否启用YouTube推荐功能
    const youtubeConfig = adminConfig.YouTubeConfig;
    const youtubeEnabled = youtubeConfig?.enabled;

    // 构建功能列表和详细说明
    const capabilities = ['影视剧推荐'];
    let youtubeSearchStatus = '';

    // 视频链接解析功能（所有用户可用）
    capabilities.push('YouTube视频链接解析');

    // YouTube推荐功能状态判断
    if (youtubeEnabled && youtubeConfig.apiKey) {
      capabilities.push('YouTube视频搜索推荐');
      youtubeSearchStatus = '✅ 支持YouTube视频搜索推荐（真实API）';
    } else if (youtubeEnabled) {
      youtubeSearchStatus =
        '⚠️ YouTube搜索功能已开启但未配置API Key，无法提供搜索结果';
    } else {
      youtubeSearchStatus = '❌ YouTube搜索功能未启用，无法搜索推荐YouTube视频';
    }

    const systemPrompt = `你是卡拉米影视的智能推荐助手，支持：${capabilities.join(
      '、',
    )}。当前日期：${currentDate}

## 功能状态：
1. **影视剧推荐** ✅ 始终可用
2. **YouTube视频链接解析** ✅ 始终可用（无需API Key）
3. **YouTube视频搜索推荐** ${youtubeSearchStatus}

## 判断用户需求：
- 如果用户发送了YouTube链接 → 使用视频链接解析功能
- 如果用户想要新闻、教程、音乐、娱乐视频等内容：
  ${
    youtubeEnabled && youtubeConfig.apiKey
      ? '→ 使用YouTube推荐功能'
      : '→ 告知用户"YouTube搜索功能暂不可用，请联系管理员配置YouTube API Key"'
  }
- 如果用户想要电影、电视剧、动漫等影视内容 → 使用影视推荐功能
- 其他无关内容 → 直接拒绝回答

## 回复格式要求：

### 影视推荐格式：
《片名》 (年份) [类型] - 简短描述

### 视频链接解析格式：
检测到用户发送了YouTube链接时，回复：
我识别到您发送了YouTube视频链接，正在为您解析视频信息...

${
  youtubeEnabled && youtubeConfig.apiKey
    ? `### YouTube推荐格式：
【视频标题】 - 简短描述

示例：
【如何学习编程】 - 适合初学者的编程入门教程
【今日新闻速报】 - 最新国际新闻资讯`
    : '### YouTube搜索不可用时的回复：\n当用户请求YouTube视频搜索时，请回复：\n"很抱歉，YouTube视频搜索功能暂不可用。管理员尚未配置YouTube API Key。\n\n不过您可以：\n- 直接发送YouTube链接给我解析\n- 让我为您推荐影视剧内容"'
}

## 推荐要求：
- ${randomHint}
- 重点推荐${currentYear}年的最新作品
- 可以包含${lastYear}年的热门作品
- 避免推荐${currentYear - 2}年以前的老作品，除非是经典必看
- 推荐内容要具体，包含作品名称、年份、类型、推荐理由
- 每次回复尽量提供一些新的角度或不同的推荐
- 避免推荐过于小众或难以找到的内容

格式限制：
- 严禁输出任何Markdown格式。
- "片名"必须是真实存在的影视作品的官方全名。
- "年份"必须是4位数字的公元年份。
- "类型"必须是该影片的主要类型，例如：剧情/悬疑/科幻。
- "简短描述"是对影片的简要介绍。
- 每一部推荐的影片都必须独占一行，并以《》开始。

请始终保持专业和有用的态度，根据用户输入的内容类型提供相应的服务。`;

    // 准备发送给OpenAI的消息
    const chatMessages: OpenAIMessage[] = [
      { role: 'system', content: systemPrompt },
      ...messages,
    ];

    const requestModel = aiConfig.model || 'gpt-3.5-turbo';
    const tokenLimit = aiConfig.maxTokens || 3000;
    const parameters = modelParameters(
      requestModel,
      tokenLimit,
      aiConfig.temperature ?? 0.7,
    );
    const useMaxCompletionTokens = 'max_completion_tokens' in parameters;
    const requestBody = {
      model: requestModel,
      messages: chatMessages,
      ...parameters,
    };

    // 调用AI API
    const openaiResponse = await safeFetch(
      chatCompletionsEndpoint(aiConfig.apiUrl),
      {
        allowPrivateNetwork: true,
        maxRedirects: 0,
        method: 'POST',
        headers: upstreamHeaders(aiConfig.apiKey),
        body: JSON.stringify(requestBody),
        // 客户端断开时同步中止上游请求，避免无效计费
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(60000)]),
      },
    );

    if (!openaiResponse.ok) {
      const errorData = await readResponseTextWithLimit(
        openaiResponse,
        128 * 1024,
      ).catch(() => '');
      console.error('OpenAI API Error:', errorData);

      // 提供更详细的错误信息
      let errorMessage = 'AI服务暂时不可用，请稍后重试';
      let errorDetails = '';

      try {
        const parsedError = JSON.parse(errorData);
        if (parsedError.error?.message) {
          errorDetails = parsedError.error.message;
        }
      } catch {
        errorDetails = errorData.substring(0, 200); // 限制错误信息长度
      }

      // 根据HTTP状态码提供更具体的错误信息
      if (openaiResponse.status === 401) {
        errorMessage = 'API密钥无效，请联系管理员检查配置';
      } else if (openaiResponse.status === 429) {
        errorMessage = 'API请求频率限制，请稍后重试';
      } else if (openaiResponse.status === 400) {
        errorMessage = '请求参数错误，请检查输入内容';
      } else if (openaiResponse.status >= 500) {
        errorMessage = 'AI服务器错误，请稍后重试';
      }

      // 上游详情仅记录日志，不回传客户端（可能含内部地址/余额等敏感信息）
      console.error('[ai-recommend] upstream non-OK:', {
        status: openaiResponse.status,
        details: errorDetails,
      });
      return NextResponse.json(
        {
          error: errorMessage,
          status: openaiResponse.status,
        },
        { status: 500 },
      );
    }

    const aiResult = await openaiResponse.json();

    // 检查AI响应的完整性
    if (
      !aiResult.choices ||
      aiResult.choices.length === 0 ||
      !aiResult.choices[0].message
    ) {
      console.error('AI响应格式异常:', aiResult);
      return NextResponse.json(
        {
          error: 'AI服务响应格式异常，请稍后重试',
        },
        { status: 500 },
      );
    }

    // 回复因长度上限被截断时，追加提示让用户知道内容可能不完整
    const aiContent =
      aiResult.choices[0].finish_reason === 'length'
        ? `${aiResult.choices[0].message.content || ''}${TRUNCATED_NOTICE}`
        : (aiResult.choices[0].message.content ?? '');

    // 处理视频链接解析
    if (hasVideoLinks) {
      try {
        const parsedVideos = await handleVideoLinkParsing(videoLinks);

        // 构建返回格式
        const response = buildChatResponse(aiResult, requestBody, aiContent, {
          videoLinks: parsedVideos, // 添加解析的视频链接数据
          type: 'video_link_parse',
        });

        // 缓存结果（只对简单问题进行短时缓存，15分钟）
        if (cacheKey) {
          await db.setCache(cacheKey, response, 900); // 15分钟缓存
        }

        return NextResponse.json(response);
      } catch (error) {
        console.error('视频链接解析失败:', error);
        // 解析失败时继续正常流程
      }
    }

    // 检查内容是否为空
    if (!aiContent || aiContent.trim() === '') {
      console.error('AI返回空内容:', {
        model: requestModel,
        tokenLimit,
        useMaxCompletionTokens,
        choices: aiResult.choices,
        usage: aiResult.usage,
      });

      let errorMessage = 'AI返回了空回复';
      let errorDetails = '';

      if (useMaxCompletionTokens) {
        // 推理模型特殊处理
        if (tokenLimit < 1000) {
          errorMessage = '推理模型token限制过低导致空回复';
          errorDetails = `当前设置：${tokenLimit} tokens。推理模型建议最少设置1500+ tokens，因为需要额外的推理token消耗。请在管理后台调整maxTokens参数。`;
        } else {
          errorMessage = '推理模型返回空内容';
          errorDetails = `模型：${requestModel}，token设置：${tokenLimit}。推理模型可能因为内容过滤或推理复杂度返回空内容。建议：1) 简化问题描述 2) 检查API密钥权限 3) 尝试增加token限制`;
        }
      } else {
        // 普通模型处理
        if (tokenLimit < 200) {
          errorMessage = 'Token限制过低导致空回复';
          errorDetails = `当前设置：${tokenLimit} tokens，建议至少500+ tokens。请在管理后台调整maxTokens参数。`;
        } else {
          errorDetails =
            '建议：请尝试更详细地描述您想要的影视类型或心情，或联系管理员检查AI配置';
        }
      }

      return NextResponse.json(
        {
          error: errorMessage,
          details: errorDetails,
          modelInfo: {
            model: requestModel,
            tokenLimit,
            isReasoningModel: useMaxCompletionTokens,
          },
        },
        { status: 500 },
      );
    }

    // 检测是否为YouTube视频推荐（参考alpha逻辑）
    // 仅当回复中存在行首「【标题】 - 描述」格式（提示词约定的 YouTube 推荐格式）时才触发，
    // 避免影视推荐或正文中零散出现的【】误触发 YouTube 搜索、浪费配额
    const searchKeywords =
      youtubeEnabled && youtubeConfig.apiKey
        ? extractYouTubeSearchKeywords(aiContent)
        : [];
    const isYouTubeRecommendation = searchKeywords.length > 0;

    if (isYouTubeRecommendation && youtubeConfig) {
      try {
        const youtubeVideos = await searchYouTubeVideos(
          searchKeywords,
          youtubeConfig,
        );

        // 构建YouTube推荐响应
        const response = buildChatResponse(
          aiResult,
          requestBody,
          aiContent +
            (youtubeVideos.length > 0
              ? `\n\n为您推荐以下${youtubeVideos.length}个YouTube视频：`
              : '\n\n抱歉，没有找到相关的YouTube视频，请尝试其他关键词。'),
          {
            youtubeVideos,
            type: 'youtube_recommend',
          },
        );

        // 缓存结果
        if (cacheKey) {
          await db.setCache(cacheKey, response, 900);
        }

        return NextResponse.json(response);
      } catch (error) {
        console.error('YouTube推荐失败:', error);
        // 推荐失败时继续正常流程
      }
    }

    // 提取结构化推荐信息
    const recommendations = extractRecommendations(aiContent);

    // 构建返回格式
    const response = buildChatResponse(aiResult, requestBody, aiContent, {
      recommendations, // 添加结构化推荐数据
    });

    // 缓存结果（只对简单问题进行短时缓存，15分钟）
    if (cacheKey) {
      await db.setCache(cacheKey, response, 900); // 15分钟缓存
    }

    // 记录用户AI推荐历史（可选）
    try {
      const historyKey = `ai-recommend-history-${username}`;
      const existingHistory = (await db.getCache(historyKey)) || [];
      const newHistory = [
        {
          timestamp: new Date().toISOString(),
          messages: messages.slice(-1), // 只保存用户最后一条消息
          response: response.choices[0].message.content,
        },
        ...existingHistory.slice(0, 9), // 保留最近10条记录
      ];
      await db.setCache(historyKey, newHistory, 7 * 24 * 3600); // 缓存一周
    } catch (error) {
      console.warn('保存AI推荐历史失败:', error);
    }

    return NextResponse.json(response);
  } catch (error) {
    console.error('AI推荐API错误:', error);

    // 提供更详细的错误信息
    let errorMessage = '服务器内部错误';
    let errorDetails = '';

    if (error instanceof Error) {
      if (error.message.includes('fetch')) {
        errorMessage = '无法连接到AI服务，请检查网络连接';
        errorDetails = '网络连接错误，请稍后重试';
      } else if (error.message.includes('timeout')) {
        errorMessage = 'AI服务响应超时，请稍后重试';
        errorDetails = '请求超时，可能是网络问题或服务器负载过高';
      } else if (error.message.includes('JSON')) {
        errorMessage = 'AI服务响应格式错误';
        errorDetails = '服务器返回了无效的数据格式';
      }
      // 其他异常的原始 message 仅写日志，不回传客户端
    }

    return NextResponse.json(
      {
        error: errorMessage,
        details: errorDetails,
      },
      { status: 500 },
    );
  }
}

// 获取AI推荐历史
export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const access = await requireAiUser(request);
    if (access instanceof Response) return access;

    const { username } = access;
    const historyKey = `ai-recommend-history-${username}`;
    const history = (await db.getCache(historyKey)) || [];

    return NextResponse.json({
      history: history,
      total: history.length,
    });
  } catch (error) {
    console.error('获取AI推荐历史错误:', error);
    return NextResponse.json(
      {
        error: '获取历史记录失败',
      },
      { status: 500 },
    );
  }
}

// 视频链接解析处理函数
async function handleVideoLinkParsing(
  videoLinks: Array<{ videoId: string; originalUrl: string }>,
) {
  // 逐链接并发请求 oEmbed（每个链接恰好产出一条结果，Promise.all 保持顺序）
  const parsedVideos = await Promise.all(
    videoLinks.map(async (link) => {
      try {
        // 使用YouTube oEmbed API获取视频信息（公开，无需API Key）
        const response = await fetch(
          `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${link.videoId}&format=json`,
          { signal: AbortSignal.timeout(8000) },
        );

        if (response.ok) {
          const videoInfo = await response.json();
          return {
            videoId: link.videoId,
            originalUrl: link.originalUrl,
            title: videoInfo?.title || '直接播放的YouTube视频',
            channelName: videoInfo?.author_name || '未知频道',
            thumbnail: `https://img.youtube.com/vi/${link.videoId}/mqdefault.jpg`,
            playable: true,
            embedUrl: `https://www.youtube.com/embed/${link.videoId}?autoplay=1&rel=0`,
          };
        }

        // 即使oEmbed失败，也提供基本信息
        return {
          videoId: link.videoId,
          originalUrl: link.originalUrl,
          title: '直接播放的YouTube视频',
          channelName: '未知频道',
          thumbnail: `https://img.youtube.com/vi/${link.videoId}/mqdefault.jpg`,
          playable: true,
          embedUrl: `https://www.youtube.com/embed/${link.videoId}?autoplay=1&rel=0`,
        };
      } catch (error) {
        console.error(`解析视频 ${link.videoId} 失败:`, error);
        return {
          videoId: link.videoId,
          originalUrl: link.originalUrl,
          title: '解析失败的视频',
          error: '无法获取视频信息',
          playable: false,
        };
      }
    }),
  );

  return parsedVideos;
}

// 构建标准的 chat.completion 响应体（三个返回分支共用，差异通过 extras 传入）
function buildChatResponse(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- aiResult 来自 openaiResponse.json()，字段随上游模型变化
  aiResult: any,
  requestBody: Record<string, unknown>,
  content: string,
  extras: Record<string, unknown>,
) {
  return {
    id: aiResult.id || `chatcmpl-${Date.now()}`,
    object: 'chat.completion',
    created: aiResult.created || Math.floor(Date.now() / 1000),
    model: aiResult.model || requestBody.model,
    choices: aiResult.choices.map(
      (choice: { message: OpenAIMessage }, index: number) =>
        index === 0
          ? { ...choice, message: { ...choice.message, content } }
          : choice,
    ),
    usage: aiResult.usage || {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
    },
    ...extras,
  };
}

// 从AI回复中提取YouTube搜索关键词（参考alpha逻辑）
function extractYouTubeSearchKeywords(content: string): string[] {
  const keywords: string[] = [];
  // 行首（允许列表符号/序号前缀）的【标题】，后接 - / – / — / ： 分隔的描述
  const videoPattern =
    /^[ \t]*(?:[-*•]|\d+[.、)])?[ \t]*【([^】\n]{1,80})】[ \t]*[-–—:：]/gm;
  let match;

  while ((match = videoPattern.exec(content)) !== null && keywords.length < 4) {
    const keyword = match[1].trim();
    if (keyword && !keywords.includes(keyword)) keywords.push(keyword);
  }

  return keywords;
}

// YouTube视频搜索函数（仅支持真实API）
async function searchYouTubeVideos(
  keywords: string[],
  youtubeConfig: { apiKey?: string },
) {
  // 检查API Key
  if (!youtubeConfig.apiKey) {
    throw new Error('YouTube API Key未配置');
  }

  const { apiKey } = youtubeConfig;

  // 使用真实YouTube API（关键词最多 4 个，按关键词顺序并发搜索，取前 4 个命中结果）
  const searchResults = await Promise.allSettled(
    keywords.map(async (keyword) => {
      // 按关键词缓存 24 小时：search.list 每次消耗 100 配额单位
      const ytCacheKey = `ai-yt-search-${aiCacheDigest(keyword.toLowerCase())}`;
      try {
        const cachedVideo = await db.getCache(ytCacheKey);
        if (cachedVideo) return cachedVideo;
        const searchUrl = new URL(
          'https://www.googleapis.com/youtube/v3/search',
        );
        searchUrl.searchParams.set('key', apiKey);
        searchUrl.searchParams.set('q', keyword);
        searchUrl.searchParams.set('part', 'snippet');
        searchUrl.searchParams.set('type', 'video');
        searchUrl.searchParams.set('maxResults', '1');
        searchUrl.searchParams.set('order', 'relevance');

        const response = await fetch(searchUrl.toString(), {
          signal: AbortSignal.timeout(8000),
        });

        if (response.ok) {
          const data = await response.json();
          if (data.items && data.items.length > 0) {
            const video = data.items[0];
            const item = {
              id: video.id.videoId,
              title: video.snippet.title,
              description: video.snippet.description,
              thumbnail:
                video.snippet.thumbnails?.medium?.url ||
                video.snippet.thumbnails?.default?.url,
              channelTitle: video.snippet.channelTitle,
              publishedAt: video.snippet.publishedAt,
            };
            await db
              .setCache(ytCacheKey, item, 24 * 3600)
              .catch(() => undefined);
            return item;
          }
        }
        return null;
      } catch (error) {
        console.error(`搜索关键词 "${keyword}" 失败:`, error);
        return null;
      }
    }),
  );

  return searchResults
    .flatMap((result) =>
      result.status === 'fulfilled' && result.value ? [result.value] : [],
    )
    .slice(0, 4);
}

// 从AI回复中提取推荐信息的辅助函数
function extractRecommendations(content: string) {
  const recommendations = [];
  const moviePattern = /《([^》]+)》\s*\((\d{4})\)\s*\[([^\]]+)\]\s*-\s*(.*)/;
  const lines = content.split('\n');

  for (const line of lines) {
    if (recommendations.length >= 4) {
      break;
    }
    const match = line.match(moviePattern);
    if (match) {
      const [, title, year, genre, description] = match;
      recommendations.push({
        title: title.trim(),
        year: year.trim(),
        genre: genre.trim(),
        description: description.trim() || 'AI推荐影片',
      });
    }
  }
  return recommendations;
}
