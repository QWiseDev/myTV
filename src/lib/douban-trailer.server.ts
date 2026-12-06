import { db } from '@/lib/db';

import { fetchDoubanWithVerification } from './douban-anti-crawler';

/**
 * 豆瓣预告片（首页 Banner 视频层）服务端抓取：
 * m.douban.com rexar API 返回 trailers[0].video_url（豆瓣 CDN 签名 mp4）。
 * 签名 URL 带时间戳会过期，成功结果短缓存 + 视频代理侧失败自愈；
 * 「真实无预告片」长缓存避免反复打上游；瞬时失败不落缓存（参考 TMDB 横图缓存策略）。
 */

const REXAR_API_BASE = 'https://m.douban.com/rexxar/api/v2';

const REXAR_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://movie.douban.com/explore',
  Origin: 'https://movie.douban.com',
};

// 签名 URL 有效期未知（实测路径含时间戳），缓存 2h 由视频代理 403/404 自愈兜底
const TRAILER_URL_CACHE_TTL = 2 * 60 * 60;
const TRAILER_MISS_CACHE_TTL = 24 * 60 * 60;
// 查不到预告片时写入缓存的哨兵值（与 TMDB 横图 miss 缓存同策略）
const TRAILER_MISS_SENTINEL = '';

const REXAR_FETCH_TIMEOUT_MS = 8000;

interface RexarTrailerResponse {
  trailers?: Array<{ video_url?: string }>;
}

/**
 * rexar API 电影/剧集双端点：电影 404/重定向时剧集条目在 tv 端点。
 * 返回 null 表示「确定性无预告片」（上游给出过明确答复）；
 * 全端点瞬时失败（超时/网络错误/挑战页）时抛错，由调用方避免落缓存毒化。
 */
async function fetchRexarTrailer(doubanId: number): Promise<string | null> {
  // 至少一个端点给出过确定性答复（非 3xx 的 HTTP 响应）
  let sawDefiniteResponse = false;
  for (const kind of ['movie', 'tv']) {
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      REXAR_FETCH_TIMEOUT_MS,
    );
    try {
      const response = await fetchDoubanWithVerification(
        `${REXAR_API_BASE}/${kind}/${doubanId}`,
        {
          signal: controller.signal,
          headers: REXAR_HEADERS,
        },
      );
      clearTimeout(timeoutId);

      // fetchDoubanWithVerification 以 redirect:'manual' 工作：3xx 且非 sec.douban.com
      // 视为类型不匹配（movie 条目在 tv 端点），换端点重试
      if (response.status >= 300 && response.status < 400) {
        continue;
      }
      sawDefiniteResponse = true;
      if (!response.ok) continue;

      const data = (await response.json()) as RexarTrailerResponse | null;
      const videoUrl = data?.trailers?.[0]?.video_url;
      if (videoUrl && videoUrl.startsWith('http')) {
        return videoUrl;
      }
      // JSON 正常但无预告片：无需再试另一个端点
      return null;
    } catch {
      // 超时/网络错误/挑战页解析失败：瞬时失败，换端点再试一次
      clearTimeout(timeoutId);
      continue;
    }
  }
  if (!sawDefiniteResponse) {
    throw new Error(`rexar 全端点瞬时失败: ${doubanId}`);
  }
  return null;
}

/**
 * 取豆瓣预告片 mp4 直链（带服务端缓存）。
 * 返回 null 表示「确认无预告片（已缓存）」或「瞬时失败（未缓存，下次重试）」。
 */
const TRAILER_CACHE_KEY_PREFIX = 'srv:douban-trailer_url:';

export async function getDoubanTrailerUrl(
  doubanId: number,
): Promise<string | null> {
  const cacheKey = `${TRAILER_CACHE_KEY_PREFIX}${doubanId}`;

  try {
    const cached = await db.getCache(cacheKey);
    if (cached !== null && cached !== undefined) {
      return cached === TRAILER_MISS_SENTINEL ? null : cached;
    }
  } catch (cacheError) {
    console.warn('[豆瓣预告片] 缓存读取失败:', cacheError);
  }

  // 立即赋值，无需初始化；catch 分支直接 return null
  let videoUrl: string | null;
  try {
    videoUrl = await fetchRexarTrailer(doubanId);
  } catch (error) {
    console.warn(
      `[豆瓣预告片] ${doubanId} 抓取失败:`,
      (error as Error)?.message,
    );
    return null;
  }

  try {
    if (videoUrl) {
      await db.setCache(cacheKey, videoUrl, TRAILER_URL_CACHE_TTL);
    } else {
      await db.setCache(
        cacheKey,
        TRAILER_MISS_SENTINEL,
        TRAILER_MISS_CACHE_TTL,
      );
    }
  } catch (cacheError) {
    console.warn('[豆瓣预告片] 缓存写入失败:', cacheError);
  }

  return videoUrl;
}

/** 视频代理 403/404 自愈：清除可能过期的签名 URL 缓存，下次请求重抓 */
export async function invalidateDoubanTrailerUrl(
  doubanId: number,
): Promise<void> {
  try {
    await db.deleteCache(`${TRAILER_CACHE_KEY_PREFIX}${doubanId}`);
  } catch (cacheError) {
    console.warn('[豆瓣预告片] 缓存删除失败:', cacheError);
  }
}
