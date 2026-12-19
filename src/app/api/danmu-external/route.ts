import { NextRequest, NextResponse } from 'next/server';

import { searchFromCaijiAPI } from '@/lib/danmu/caiji';
import { extractPlatformUrls } from '@/lib/danmu/douban-platform';
import {
  extractEpisodeDate,
  extractEpisodeNumber,
  extractEpisodeSplitDirection,
  extractEpisodeVariant,
  numberedVariantEpisode,
} from '@/lib/danmu/episode-match';
import {
  fetchDanmuFromKlmAPI,
  fetchDanmuFromKlmEpisode,
  isSupportedDanmuPlatformUrl,
} from '@/lib/danmu/klm';
import { sampleDanmuItems } from '@/lib/danmu/sampling';
import { fetchDanmuFromAPI, fetchDanmuFromXMLAPI } from '@/lib/danmu/sources';
import type {
  DanmuItem,
  KlmResolvedEpisode,
  PlatformUrl,
} from '@/lib/danmu/types';
import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import {
  checkGuestRateLimit,
  requireGuestAccessOrResponse,
} from '@/lib/guest-source';
import { markRequestScoped } from '@/lib/request-scope';

// danmu_api 按「标题+年份+集数」匹配到剧集时的统一响应结构
function klmEpisodeResponse(result: {
  danmu: DanmuItem[];
  resolvedEpisode: KlmResolvedEpisode | null;
}) {
  return NextResponse.json({
    danmu: result.danmu,
    platforms: [
      {
        platform: 'logvar_episode',
        episodeId: result.resolvedEpisode?.episodeId,
        title: result.resolvedEpisode?.animeTitle,
        episodeTitle: result.resolvedEpisode?.episodeTitle,
        count: result.danmu.length,
      },
    ],
    total: result.danmu.length,
  });
}

export async function GET(request: NextRequest) {
  await markRequestScoped();
  const user = await resolveActiveRequestUser(request);
  if (!user) {
    const guestDenied = await requireGuestAccessOrResponse(null);
    if (guestDenied) return guestDenied;
    const rateLimited = await checkGuestRateLimit(request, 'danmu-external');
    if (rateLimited) return rateLimited;
  }

  const { searchParams } = new URL(request.url);
  const rawDoubanId = searchParams.get('douban_id')?.trim() || null;
  const doubanId =
    rawDoubanId && /^\d{1,20}$/.test(rawDoubanId) ? rawDoubanId : null;
  const title = searchParams.get('title');
  const year = searchParams.get('year');
  const rawVideoUrl = searchParams.get('video_url');
  const videoUrl =
    rawVideoUrl && rawVideoUrl.length <= 2048 ? rawVideoUrl : null;
  // 本地集名与同版式内序数：综艺智能匹配（日期/版式/序数综合打分）用
  const episodeTitle = searchParams.get('episode_title')?.slice(0, 100) || null;
  const variantNumber = numberedVariantEpisode(episodeTitle || '', year);
  // 混排列表中的第 48、49 项可能同属第 10 期，按集名取期号并单独核对上下段。
  const titleNumber =
    episodeTitle &&
    extractEpisodeVariant(episodeTitle) === '正片' &&
    !extractEpisodeDate(episodeTitle, year)
      ? extractEpisodeNumber(episodeTitle)
      : null;
  const splitDirection =
    titleNumber && episodeTitle
      ? extractEpisodeSplitDirection(episodeTitle)
      : null;
  const episode = titleNumber
    ? String(titleNumber)
    : searchParams.get('episode');
  const variantEpisodeRaw = Number.parseInt(
    searchParams.get('variant_episode') || '',
    10,
  );
  const variantEpisode =
    Number.isFinite(variantEpisodeRaw) && variantEpisodeRaw > 0
      ? variantEpisodeRaw
      : null;
  const episodeMeta = episodeTitle ? { episodeTitle, variantEpisode } : null;

  if (rawDoubanId && !doubanId && !title) {
    return NextResponse.json({ error: 'Invalid douban_id' }, { status: 400 });
  }

  if (!doubanId && !title) {
    return NextResponse.json(
      {
        error: 'Missing required parameters: douban_id or title',
      },
      { status: 400 },
    );
  }

  try {
    if (videoUrl && isSupportedDanmuPlatformUrl(videoUrl)) {
      const urlDanmu = await fetchDanmuFromKlmAPI(videoUrl);
      if (urlDanmu.length > 0) {
        return NextResponse.json({
          danmu: urlDanmu,
          platforms: [
            {
              platform: 'logvar_url',
              url: videoUrl,
              count: urlDanmu.length,
            },
          ],
          total: urlDanmu.length,
        });
      }
    }

    // klm 标题匹配是否已执行过：兜底路径不再重复执行（单次可耗时 15~25s）
    let klmEpisodeTried = false;

    if (title && !doubanId) {
      klmEpisodeTried = true;
      const directKlmResult = await fetchDanmuFromKlmEpisode(
        title,
        year,
        episode,
        episodeMeta,
      );

      if (directKlmResult.danmu.length > 0) {
        return klmEpisodeResponse(directKlmResult);
      }
    }

    // 本地集名可用时优先走自建 danmu_api 打分匹配：豆瓣 play_link 按「页面第 N
    // 个链接」取集，与源站本地集序（综艺回顾特辑/纯享/加更混排）不对齐会错绑，
    // 且海外机抓豆瓣几乎每次触发反爬挑战（实测 35~49s），远超客户端 30s 预算。
    // 打分匹配只依赖自建 danmu_api，命中即毫秒级返回；未命中再降级豆瓣/caiji。
    if (title && doubanId && episodeMeta) {
      klmEpisodeTried = true;
      const scoringResult = await fetchDanmuFromKlmEpisode(
        title,
        year,
        episode,
        episodeMeta,
      );
      if (scoringResult.danmu.length > 0) {
        return klmEpisodeResponse(scoringResult);
      }
    }

    let platformUrls: PlatformUrl[] = [];

    // 豆瓣链接仅有位置，无法区分同一期的上下段和衍生版本。
    if (doubanId && !variantNumber && (!title || !splitDirection)) {
      platformUrls = await extractPlatformUrls(
        doubanId,
        splitDirection ? searchParams.get('episode') : episode,
      );
    }

    // 如果豆瓣没有结果，使用caiji.cyou API作为备用
    if (platformUrls.length === 0 && title) {
      const caijiUrls = await searchFromCaijiAPI(
        title,
        variantNumber ? String(variantNumber) : episode,
        variantNumber || splitDirection ? episodeTitle : null,
      );
      if (caijiUrls.length > 0) {
        platformUrls = caijiUrls;
      }
    }

    const fallbackToKlmEpisode = async () => {
      // klm 标题/打分匹配已在前置环节尝试过且为空时不再重复执行
      if (title && !klmEpisodeTried) {
        const fallbackKlmResult = await fetchDanmuFromKlmEpisode(
          title,
          year,
          episode,
          episodeMeta,
        );
        if (fallbackKlmResult.danmu.length > 0) {
          return klmEpisodeResponse(fallbackKlmResult);
        }
      }

      return NextResponse.json({
        danmu: [],
        platforms: [],
        total: 0,
        message: `未找到"${title}"的视频平台链接，无法获取弹幕数据`,
      });
    };

    if (platformUrls.length === 0) {
      return fallbackToKlmEpisode();
    }

    // 并发获取多个平台的弹幕（自建 danmu_api 优先，旧外部源备用）
    const danmuPromises = platformUrls.map(async ({ platform, url }) => {
      let danmu = await fetchDanmuFromKlmAPI(url);

      if (danmu.length === 0) {
        danmu = await fetchDanmuFromXMLAPI(url);

        if (danmu.length === 0) {
          const jsonDanmu = await fetchDanmuFromAPI(url);

          if (jsonDanmu.length > 0) {
            danmu = jsonDanmu;
          }
        }
      }

      return { platform, danmu, url };
    });

    const results = await Promise.allSettled(danmuPromises);

    // 合并所有成功的弹幕数据
    let allDanmu: DanmuItem[] = [];
    const platformInfo: Array<{
      platform: string;
      url: string;
      count: number;
    }> = [];

    results.forEach((result) => {
      if (result.status === 'fulfilled' && result.value.danmu.length > 0) {
        allDanmu = allDanmu.concat(result.value.danmu);
        platformInfo.push({
          platform: result.value.platform,
          url: result.value.url,
          count: result.value.danmu.length,
        });
      }
    });

    // 若豆瓣/采集链接均未取到弹幕，仍兜底走自建 danmu_api 标题匹配
    if (allDanmu.length === 0) {
      return fallbackToKlmEpisode();
    }

    // 按时间排序
    allDanmu.sort((a, b) => a.time - b.time);

    // 去重处理：精确到 0.01s + 文本 + 模式 + 统一大小写颜色
    const uniqueDanmu: DanmuItem[] = [];
    const seenMap = new Map<string, boolean>();

    const DEDUP_BATCH_SIZE = 100;
    for (let i = 0; i < allDanmu.length; i += DEDUP_BATCH_SIZE) {
      const batch = allDanmu.slice(i, i + DEDUP_BATCH_SIZE);

      batch.forEach((danmu) => {
        const normalizedText = danmu.text.trim().toLowerCase();
        const timeKey = Math.round(danmu.time * 100) / 100;
        const normalizedColor = (danmu.color || 'default').toUpperCase();
        const uniqueKey = `${timeKey}_${normalizedText}_${danmu.mode ?? 0}_${normalizedColor}`;

        if (!seenMap.has(uniqueKey)) {
          seenMap.set(uniqueKey, true);
          uniqueDanmu.push(danmu);
        }
      });

      if (i % (DEDUP_BATCH_SIZE * 5) === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    const danmu = sampleDanmuItems(uniqueDanmu);
    return NextResponse.json({
      danmu,
      platforms: platformInfo,
      total: danmu.length,
    });
  } catch (error) {
    console.error('外部弹幕获取失败:', error);
    return NextResponse.json(
      {
        error: '获取外部弹幕失败',
        danmu: [],
      },
      { status: 500 },
    );
  }
}
