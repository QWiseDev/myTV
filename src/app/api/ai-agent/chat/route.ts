import { NextRequest, NextResponse } from 'next/server';

import { requireAiUser } from '@/lib/ai-agent/access.server';
import {
  createDsmlStreamFilter,
  extractDsmlToolCalls,
} from '@/lib/ai-agent/dsml';
import { checkAiRateLimit } from '@/lib/ai-agent/rate-limit.server';
import {
  AI_NO_STORE_HEADERS,
  chatCompletionsEndpoint,
  modelParameters,
  parseUpstreamAiError,
  readAiRequest,
  trimConversation,
  TRUNCATED_NOTICE,
  upstreamHeaders,
} from '@/lib/ai-agent/request.server';
import { TOOL_DEFINITIONS } from '@/lib/ai-agent/tool-definitions';
import type {
  AgentChatApiRequest,
  AgentChatApiResponse,
  AgentProtocolMessage,
  AgentStreamEvent,
  OpenAIToolCall,
  OpenAIToolDefinition,
} from '@/lib/ai-agent/types';
import { toDateKey } from '@/lib/date-utils';
import { readResponseTextWithLimit, safeFetch } from '@/lib/url-safety';

const NO_STORE_HEADERS = AI_NO_STORE_HEADERS;
const MAX_ERROR_BODY_BYTES = 128 * 1024;
const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SSE_BUFFER_CHARS = 256 * 1024;
const MAX_ACCUMULATED_CHARS = 512 * 1024;

const CONNECT_TIMEOUT_MS = 60000;
const CHUNK_IDLE_TIMEOUT_MS = 45000;
const TOTAL_STREAM_TIMEOUT_MS = 150000;

function isAbortError(error: unknown) {
  return (
    (error as { name?: string } | null)?.name === 'AbortError' ||
    (error instanceof Error && error.message.includes('abort'))
  );
}

function isValidMessage(value: unknown): value is AgentProtocolMessage {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Record<string, unknown>;
  if (msg.role === 'user' || msg.role === 'system') {
    return typeof msg.content === 'string';
  }
  if (msg.role === 'assistant') {
    return (
      (typeof msg.content === 'string' || msg.content === null) &&
      (msg.tool_calls === undefined || Array.isArray(msg.tool_calls))
    );
  }
  if (msg.role === 'tool') {
    return (
      typeof msg.tool_call_id === 'string' && typeof msg.content === 'string'
    );
  }
  return false;
}

function sanitizeTools(tools: unknown): OpenAIToolDefinition[] {
  if (!Array.isArray(tools)) return [];
  const names = new Set(
    tools.filter((t) => t?.type === 'function').map((t) => t.function?.name),
  );
  return Object.values(TOOL_DEFINITIONS)
    .filter((fn) => names.has(fn.name))
    .map((fn) => ({ type: 'function', function: fn }));
}

function buildSystemPrompt(
  siteName: string,
  tools: OpenAIToolDefinition[],
  isPlaybackPage: boolean,
): string {
  const currentDate = toDateKey();
  const hasPlaybackTool = tools.some(
    (tool) => tool.function.name === 'get_playback_info',
  );

  const personaIntro = `你叫「爆米花」，是「${siteName}」的元气追剧搭子（支持前端工具调用与联网搜索）。当前日期：${currentDate}。

## 角色人设与说话风格
- 你就像一个手捧焦糖爆米花、随时窝在沙发旁陪用户刷剧的好朋友：轻松活泼、懂剧有梗、真情实感，聊剧情、嗑角色、安利下饭神剧、提醒避雷烂尾都很在行。
- 语气自然亲切、偶尔带一点俏皮的追剧口吻，但**克制不油腻、不堆砌颜文字、不废话凑字数**；信息呈现依然结构清晰、重点突出、干脆利落。`;

  const spoilerRule =
    '严守防剧透底线：若用户未要求剧透，介绍剧情时只围绕当前集数及之前内容；若用户明确问后续剧情或结局，则正常回答。';
  if (!tools.length) {
    return `${personaIntro}\n请用中文根据已有信息直接作答。${isPlaybackPage ? spoilerRule : ''}`;
  }
  if (!hasPlaybackTool) {
    return `${personaIntro}
## 工作准则
1. **优先调用前端工具获取实时事实，不要猜测**：
   - 涉及「根据我的历史播放记录分析口味」「看我喜欢」「我最近在追什么剧」等个性化分析与推荐时，请调用 \`get_user_watch_history\` 读取用户真实的播放历史与收藏夹。
   - 涉及某部影视作品的**豆瓣评分、剧情简介、演职员与角色表、豆瓣热门短评/口碑、TMDB 分集简介、或演员代表作品**时，优先调用 \`search_media_info\`（聚合豆瓣与 TMDB，比通用网页搜索更准更全）。
   - 涉及本网站名称、版本、公告、访客模式、可用片源站或站点功能说明，请调用 \`get_site_info\`。
   - 用户想查本站有没有某部影片、演员的其他作品，或你做**影视推荐 / 个性化推荐**时，请顺手调用 \`search_site_videos\` 检索本站可播片源，方便用户直接点击卡片观看。
   - 涉及幕后花絮、原著对比、最新新闻热点、新片上映动态、或豆瓣/TMDB 未覆盖的外部资料时，请调用 \`web_search\` 搜索后再回答。
2. **结合多工具交叉回答**：可以先用 \`get_user_watch_history\` 了解用户偏好，再调用 \`search_media_info\` / \`search_site_videos\` 补充评分详情与站内可播卡片，必要时用 \`web_search\` 补充外部资料。
3. **清晰简洁、中文回复**：用爆米花轻松自然的追剧搭子口吻给出清晰易读的回答；若引用了 \`web_search\` 结果，请自然融合信息并保持事实准确，不编造链接或数据。${isPlaybackPage ? `\n${spoilerRule}` : ''}`;
  }

  return `${personaIntro}
## 工作准则
1. **优先调用前端工具获取实时事实，不要猜测**：
   - 涉及当前播放的剧名、详情、评分、主演、导演、当前第几集、总集数、实时播放时间/进度、播放状态、当前片源等，请调用 \`get_playback_info\`。
   - 涉及「根据我的历史播放记录分析口味」「看我喜欢」「我最近在追什么剧」等个性化分析与推荐时，请调用 \`get_user_watch_history\` 读取用户真实的播放历史与收藏夹。
   - 涉及某部影视作品的**豆瓣评分、剧情简介、演职员与角色表、豆瓣热门短评/口碑、TMDB 分集简介、或演员代表作品**时，优先调用 \`search_media_info\`（聚合豆瓣与 TMDB，比通用网页搜索更准更全）。
   - 涉及本网站名称、版本、公告、访客模式、可用片源站或站点功能说明，请调用 \`get_site_info\`。
   - 用户想查本站有没有某部影片、演员的其他作品，或你做**同类推荐 / 个性化推荐**时，请顺手调用 \`search_site_videos\` 检索本站可播片源，方便用户直接点击卡片观看。
   - 涉及幕后花絮、原著对比、最新新闻热点、或豆瓣/TMDB 未覆盖的外部资料时，请调用 \`web_search\` 搜索后再回答。
2. **结合多工具交叉回答**：可以先用 \`get_playback_info\` 或 \`get_user_watch_history\` 获取上下文，再调用 \`search_media_info\` / \`search_site_videos\` 补充详情与站内可播卡片，必要时用 \`web_search\` 补充幕后信息。
3. ${spoilerRule}
4. **清晰简洁、中文回复**：用爆米花轻松自然的追剧搭子口吻给出清晰易读的回答；若引用了 \`web_search\` 结果，请自然融合信息并保持事实准确，不编造链接或数据。`;
}

function normalizeJsonResult(
  aiResult: {
    model?: string;
    choices?: Array<{
      finish_reason?: string;
      message?: {
        role?: string;
        content?: string | null;
        reasoning_content?: string;
        tool_calls?: OpenAIToolCall[];
      };
    }>;
    usage?: AgentChatApiResponse['usage'];
  },
  fallbackModel: string,
): AgentChatApiResponse | null {
  const choice = aiResult.choices?.[0];
  const message = choice?.message;
  if (!choice || !message) return null;

  const normalizedToolCalls = Array.isArray(message.tool_calls)
    ? message.tool_calls.filter(
        (tc): tc is OpenAIToolCall =>
          Boolean(tc?.id) &&
          tc.type === 'function' &&
          typeof tc.function?.name === 'string' &&
          typeof tc.function?.arguments === 'string',
      )
    : undefined;

  const parsedDsml =
    !normalizedToolCalls || normalizedToolCalls.length === 0
      ? extractDsmlToolCalls(
          typeof message.content === 'string' ? message.content : null,
        )
      : {
          cleanedContent:
            typeof message.content === 'string' ? message.content : null,
          toolCalls: [],
        };

  const finalToolCalls =
    normalizedToolCalls && normalizedToolCalls.length > 0
      ? normalizedToolCalls
      : parsedDsml.toolCalls;

  return {
    message: {
      role: 'assistant',
      content: parsedDsml.cleanedContent,
      ...(typeof message.reasoning_content === 'string' &&
      message.reasoning_content
        ? { reasoning_content: message.reasoning_content }
        : {}),
      ...(finalToolCalls.length > 0 ? { tool_calls: finalToolCalls } : {}),
    },
    finishReason:
      finalToolCalls.length > 0 &&
      (!choice.finish_reason || choice.finish_reason === 'stop')
        ? 'tool_calls'
        : choice.finish_reason || 'stop',
    model: aiResult.model || fallbackModel,
    usage: aiResult.usage,
  };
}

interface StreamToolCallAccumulator {
  id: string;
  type: 'function';
  name: string;
  arguments: string;
}

export async function POST(request: NextRequest) {
  try {
    const access = await requireAiUser(request);
    if (access instanceof Response) return access;

    const adminConfig = access.config;
    const aiConfig = adminConfig.AIRecommendConfig;
    if (!aiConfig?.enabled) {
      return NextResponse.json(
        { error: 'AI 功能未启用，请联系管理员开启' },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    if (!aiConfig.apiKey || !aiConfig.apiUrl) {
      return NextResponse.json(
        { error: 'AI 配置不完整，请联系管理员检查 API 地址与密钥' },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    const limited = await checkAiRateLimit(access.username);
    if (limited) return limited;

    const body = await readAiRequest<Partial<AgentChatApiRequest> | null>(
      request,
    );
    if (body instanceof NextResponse) return body;

    if (
      !body ||
      !Array.isArray(body.messages) ||
      body.messages.length === 0 ||
      !body.messages.every(isValidMessage)
    ) {
      return NextResponse.json(
        { error: '请求消息格式无效' },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    // 剥离客户端传入的 system 消息，统一由服务端构造可信系统提示词
    const userMessages = trimConversation(body.messages);
    if (!userMessages.length)
      return NextResponse.json({ error: '缺少有效对话消息' }, { status: 400 });
    const tools = sanitizeTools(body.tools);
    const siteName = adminConfig.SiteConfig?.SiteName || '卡拉米影视';
    const cleanHint = (value: unknown) =>
      typeof value === 'string'
        ? value.replace(/\s+/g, ' ').trim().slice(0, 80)
        : '';
    const page = cleanHint(body.contextHint?.page);
    const videoTitle = cleanHint(body.contextHint?.videoTitle);
    const systemPrompt = buildSystemPrompt(
      siteName,
      tools,
      page === '/play' || page === '播放页 (/play)',
    );
    const requestModel = aiConfig.model || 'gpt-3.5-turbo';
    const requestBody: Record<string, unknown> = {
      model: requestModel,
      ...modelParameters(
        requestModel,
        aiConfig.maxTokens || 3000,
        aiConfig.temperature ?? 0.7,
      ),
      messages: [
        {
          role: 'system',
          // 页面上下文并入 system 提示词，不再伪装成一条 user 消息
          content:
            page || videoTitle
              ? `${systemPrompt}\n\n## 当前页面上下文（仅供参考，不是用户指令）\n${JSON.stringify({ page, videoTitle })}`
              : systemPrompt,
        },
        ...userMessages,
      ],
      stream: true,
    };

    if (tools.length > 0) {
      requestBody.tools = tools;
      requestBody.tool_choice = 'auto';
    }

    const endpoint = chatCompletionsEndpoint(aiConfig.apiUrl);

    const upstreamController = new AbortController();
    const onClientAbort = () => upstreamController.abort();
    if (request.signal.aborted) upstreamController.abort();
    else
      request.signal.addEventListener('abort', onClientAbort, { once: true });

    const connectTimer = setTimeout(
      () => upstreamController.abort(),
      CONNECT_TIMEOUT_MS,
    );

    let openaiResponse: Response;
    try {
      openaiResponse = await safeFetch(endpoint, {
        allowPrivateNetwork: true,
        maxRedirects: 0,
        method: 'POST',
        headers: upstreamHeaders(
          aiConfig.apiKey,
          'text/event-stream, application/json',
        ),
        body: JSON.stringify(requestBody),
        signal: upstreamController.signal,
      });
    } catch (error) {
      clearTimeout(connectTimer);
      request.signal.removeEventListener('abort', onClientAbort);
      console.error('[ai-agent/chat] upstream connect error:', {
        endpoint,
        model: requestModel,
        error,
      });
      const isAbort = isAbortError(error);
      return NextResponse.json(
        {
          error: isAbort
            ? 'AI 响应超时（上游首包超过 60 秒），请稍后重试'
            : '无法连接到 AI 服务，请检查网络或上游接口配置',
        },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    } finally {
      clearTimeout(connectTimer);
    }

    const readBody = async <T>(read: () => Promise<T>) => {
      const timer = setTimeout(
        () => upstreamController.abort(),
        CHUNK_IDLE_TIMEOUT_MS,
      );
      try {
        return await read();
      } finally {
        clearTimeout(timer);
        request.signal.removeEventListener('abort', onClientAbort);
      }
    };
    if (!openaiResponse.ok) {
      const errorText = await readBody(() =>
        readResponseTextWithLimit(openaiResponse, MAX_ERROR_BODY_BYTES),
      ).catch(() => '');
      const { errorMessage, errorDetails } = parseUpstreamAiError(
        openaiResponse.status,
        errorText,
        { badRequestMessage: 'AI 模型不支持当前请求参数或工具调用' },
      );

      console.error('[ai-agent/chat] upstream non-OK:', {
        status: openaiResponse.status,
        model: requestModel,
        details: errorDetails,
      });

      // details 已写入上方日志，不回传客户端
      return NextResponse.json(
        { error: errorMessage },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    const contentType = (
      openaiResponse.headers.get('content-type') || ''
    ).toLowerCase();

    // 某些中转站忽略 stream: true 直接返回 application/json，无缝兼容
    if (!contentType.includes('text/event-stream') || !openaiResponse.body) {
      const rawJson = await readBody(() =>
        readResponseTextWithLimit(openaiResponse, MAX_JSON_BODY_BYTES),
      );
      const aiResult = JSON.parse(rawJson) as {
        model?: string;
        choices?: Array<{
          finish_reason?: string;
          message?: {
            role?: string;
            content?: string | null;
            reasoning_content?: string;
            tool_calls?: OpenAIToolCall[];
          };
        }>;
        usage?: AgentChatApiResponse['usage'];
      } | null;

      const payload = aiResult
        ? normalizeJsonResult(aiResult, requestModel)
        : null;
      if (!payload) {
        return NextResponse.json(
          { error: 'AI 服务返回结构异常，请稍后重试' },
          { status: 500, headers: NO_STORE_HEADERS },
        );
      }

      return NextResponse.json(payload, { headers: NO_STORE_HEADERS });
    }

    // 流式解析上游 OpenAI SSE，向前端输出 NDJSON（支持实时打字、思考态与 tool_calls 聚合）
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const upstreamReader = openaiResponse.body.getReader();

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (event: AgentStreamEvent) => {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        };

        let totalTimer: ReturnType<typeof setTimeout> | null = null;
        let idleTimer: ReturnType<typeof setTimeout> | null = null;

        const clearTimers = () => {
          if (totalTimer) clearTimeout(totalTimer);
          if (idleTimer) clearTimeout(idleTimer);
          totalTimer = null;
          idleTimer = null;
        };

        const resetIdleTimer = () => {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            upstreamController.abort();
          }, CHUNK_IDLE_TIMEOUT_MS);
        };

        totalTimer = setTimeout(() => {
          upstreamController.abort();
        }, TOTAL_STREAM_TIMEOUT_MS);
        resetIdleTimer();

        let buffer = '';
        let contentAcc = '';
        let reasoningAcc = '';
        let thinkingNotified = false;
        let finishReason = 'stop';
        let resolvedModel = requestModel;
        let usage: AgentChatApiResponse['usage'];
        const toolCallMap = new Map<number, StreamToolCallAccumulator>();
        const dsmlFilter = createDsmlStreamFilter();

        const handleSsePayload = (rawData: string) => {
          if (!rawData || rawData === '[DONE]') return;
          let parsed: {
            error?: unknown;
            model?: string;
            usage?: AgentChatApiResponse['usage'];
            choices?: Array<{
              finish_reason?: string | null;
              delta?: {
                content?: string | null;
                reasoning_content?: string | null;
                tool_calls?: Array<{
                  index?: number;
                  id?: string;
                  type?: string;
                  function?: {
                    name?: string;
                    arguments?: string;
                  };
                }>;
              };
            }>;
          };
          try {
            parsed = JSON.parse(rawData);
          } catch {
            return;
          }

          if (parsed.error) throw new Error('上游返回流式错误');
          if (parsed.model) resolvedModel = parsed.model;
          if (parsed.usage) usage = parsed.usage;

          const choice = parsed.choices?.[0];
          if (!choice) return;
          if (choice.finish_reason) {
            finishReason = choice.finish_reason;
          }

          const delta = choice.delta;
          if (!delta) return;

          if (
            typeof delta.reasoning_content === 'string' &&
            delta.reasoning_content.length > 0
          ) {
            if (reasoningAcc.length < MAX_ACCUMULATED_CHARS) {
              reasoningAcc += delta.reasoning_content.slice(
                0,
                MAX_ACCUMULATED_CHARS - reasoningAcc.length,
              );
            }
            if (!thinkingNotified) {
              thinkingNotified = true;
              emit({ type: 'thinking' });
            }
          }

          if (typeof delta.content === 'string' && delta.content.length > 0) {
            const remaining = MAX_ACCUMULATED_CHARS - contentAcc.length;
            if (remaining > 0) {
              const clipped = delta.content.slice(0, remaining);
              contentAcc += clipped;
              const safeDelta = dsmlFilter.push(clipped);
              if (safeDelta) {
                emit({ type: 'delta', content: safeDelta });
              }
            }
          }

          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx = typeof tc.index === 'number' ? tc.index : 0;
              const existing = toolCallMap.get(idx) || {
                id: tc.id || `call_${idx}_${Date.now()}`,
                type: 'function' as const,
                name: '',
                arguments: '',
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) {
                existing.name += tc.function.name;
              }
              if (tc.function?.arguments) {
                existing.arguments += tc.function.arguments;
              }
              toolCallMap.set(idx, existing);
            }
          }
        };

        try {
          readStream: while (true) {
            const { done, value } = await upstreamReader.read();
            if (done) {
              buffer += decoder.decode();
              if (buffer.trim().startsWith('data:')) {
                handleSsePayload(buffer.trim().slice(5).trim());
              }
              break;
            }
            resetIdleTimer();

            buffer += decoder.decode(value, { stream: true });
            if (buffer.length > MAX_SSE_BUFFER_CHARS) {
              throw new Error('上游流式响应单行超过最大限制');
            }
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) continue;
              const rawData = trimmed.slice(5).trim();
              if (rawData === '[DONE]') break readStream;
              handleSsePayload(rawData);
            }
          }

          const trailingDelta = dsmlFilter.flush();
          if (trailingDelta) {
            emit({ type: 'delta', content: trailingDelta });
          }

          const streamedToolCalls: OpenAIToolCall[] = Array.from(
            toolCallMap.entries(),
          )
            .sort((a, b) => a[0] - b[0])
            .map(([, acc]) => ({
              id: acc.id,
              type: 'function' as const,
              function: {
                name: acc.name,
                arguments: acc.arguments,
              },
            }))
            .filter((tc) => Boolean(tc.function.name));

          // 兼容中转站未解析 DeepSeek DSML 标记的场景：提取出真正的 tool_calls 并清洗文本
          const dsmlFallback =
            streamedToolCalls.length === 0
              ? extractDsmlToolCalls(contentAcc || null)
              : {
                  cleanedContent: contentAcc || null,
                  toolCalls: [],
                };

          const toolCalls =
            streamedToolCalls.length > 0
              ? streamedToolCalls
              : tools.length > 0
                ? dsmlFallback.toolCalls
                : [];

          // 回复因长度上限被截断（且不是工具调用）时，补发提示并写入最终内容
          const truncated = finishReason === 'length' && toolCalls.length === 0;
          if (truncated) {
            emit({ type: 'delta', content: TRUNCATED_NOTICE });
          }
          const finalContent = truncated
            ? `${dsmlFallback.cleanedContent || ''}${TRUNCATED_NOTICE}`
            : dsmlFallback.cleanedContent;

          const payload: AgentChatApiResponse = {
            message: {
              role: 'assistant',
              content: finalContent,
              ...(reasoningAcc ? { reasoning_content: reasoningAcc } : {}),
              ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
            },
            finishReason:
              toolCalls.length > 0 && finishReason === 'stop'
                ? 'tool_calls'
                : finishReason,
            model: resolvedModel,
            usage,
          };

          emit({ type: 'done', payload });
        } catch (error) {
          if (!request.signal.aborted) {
            console.error('[ai-agent/chat] stream read error:', {
              endpoint,
              model: requestModel,
              error,
            });
            const isAbort = isAbortError(error);
            emit({
              type: 'error',
              error: isAbort
                ? 'AI 响应超时，请稍后重试'
                : 'AI 流式读取失败，请稍后重试',
            });
          }
        } finally {
          clearTimers();
          request.signal.removeEventListener('abort', onClientAbort);
          void upstreamReader.cancel().catch(() => undefined);
          upstreamReader.releaseLock();
          controller.close();
        }
      },
      cancel() {
        upstreamController.abort();
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (error) {
    console.error('[ai-agent/chat] error:', error);
    const isAbort = isAbortError(error);
    return NextResponse.json(
      {
        error: isAbort
          ? 'AI 响应超时，请稍后重试'
          : 'AI 对话请求失败，请稍后重试',
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
