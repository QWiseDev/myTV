'use client';

/**
 * 豆瓣预告片客户端缓存：按 doubanId 记忆「代理播放路径 / 确认无预告片」，
 * 仅缓存服务端成功响应，失败不落缓存以便帧位回切时重试（与 TMDB 横图客户端同策略）。
 */

const trailerMemoryCache = new Map<number, string | null>();
const inflightTrailerLookups = new Map<number, Promise<string | null>>();

export function peekCachedDoubanTrailer(
  doubanId: number,
): string | null | undefined {
  return trailerMemoryCache.get(doubanId);
}

export function clearDoubanTrailerClientCache(): void {
  trailerMemoryCache.clear();
  inflightTrailerLookups.clear();
}

export async function fetchDoubanTrailer(
  doubanId: number,
): Promise<string | null> {
  const cached = trailerMemoryCache.get(doubanId);
  if (cached !== undefined) return cached;

  const inflight = inflightTrailerLookups.get(doubanId);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const response = await fetch(
        `/api/douban/trailer?id=${encodeURIComponent(doubanId)}`,
      );
      if (!response.ok) return null;
      const payload = (await response.json()) as {
        videoUrl?: string | null;
      } | null;
      const videoUrl = payload?.videoUrl || null;
      trailerMemoryCache.set(doubanId, videoUrl);
      return videoUrl;
    } catch {
      // 网络失败：不落缓存，下次帧位激活时重试
      return null;
    } finally {
      inflightTrailerLookups.delete(doubanId);
    }
  })();

  inflightTrailerLookups.set(doubanId, task);
  return task;
}
