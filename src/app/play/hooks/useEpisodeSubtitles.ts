'use client';

import { useEffect, useMemo, useState } from 'react';

import { ClientCache } from '@/lib/client-cache';

import {
  type DanmuSearchAnimeGroup,
  matchEpisodeTitleFromDanmuAnimes,
  resolvePlayerEpisodeSubtitle,
} from '../utils/episodeSubtitles';

const CACHE_KEY_PREFIX = 'danmu-episode-subtitles-v1:';
const CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4 小时
const EMPTY_CACHE_TTL_MS = 10 * 60 * 1000; // 空结果缓存 10 分钟，避免频繁穿透

interface CacheEntry {
  animes: DanmuSearchAnimeGroup[];
  expireAt: number;
}

const memoryCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<DanmuSearchAnimeGroup[]>>();

function normalizeCacheKey(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

function isValidAnimeGroups(value: unknown): value is DanmuSearchAnimeGroup[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof (item as DanmuSearchAnimeGroup).animeTitle === 'string' &&
        Array.isArray((item as DanmuSearchAnimeGroup).episodes),
    )
  );
}

async function fetchDanmuEpisodeGroups(
  anime: string,
): Promise<DanmuSearchAnimeGroup[]> {
  const key = normalizeCacheKey(anime);
  if (!key) return [];

  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && mem.expireAt > now) {
    return mem.animes;
  }

  const existing = inFlightRequests.get(key);
  if (existing) return existing;

  const task = (async () => {
    try {
      const cached = await ClientCache.get<DanmuSearchAnimeGroup[]>(
        `${CACHE_KEY_PREFIX}${key}`,
      );
      if (isValidAnimeGroups(cached)) {
        memoryCache.set(key, {
          animes: cached,
          expireAt:
            Date.now() + (cached.length ? CACHE_TTL_MS : EMPTY_CACHE_TTL_MS),
        });
        return cached;
      }
    } catch {
      /* 忽略本地缓存读取异常 */
    }

    try {
      const response = await fetch(
        `/api/danmaku?action=search_episodes&anime=${encodeURIComponent(anime.trim())}`,
      );
      if (!response.ok) {
        // 503（未配置弹幕服务）或 429/5xx 仅做短时内存抑制，不污染持久化缓存
        memoryCache.set(key, {
          animes: [],
          expireAt: Date.now() + EMPTY_CACHE_TTL_MS,
        });
        return [];
      }

      const payload = (await response.json()) as {
        animes?: unknown;
      };
      const animes = isValidAnimeGroups(payload?.animes) ? payload.animes : [];
      const ttlMs = animes.length > 0 ? CACHE_TTL_MS : EMPTY_CACHE_TTL_MS;
      memoryCache.set(key, {
        animes,
        expireAt: Date.now() + ttlMs,
      });

      if (animes.length > 0) {
        try {
          await ClientCache.set(
            `${CACHE_KEY_PREFIX}${key}`,
            animes,
            Math.floor(ttlMs / 1000),
          );
        } catch {
          /* 忽略持久化写入异常 */
        }
      }

      return animes;
    } catch {
      return [];
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, task);
  return task;
}

export function resetEpisodeSubtitlesCacheForTest() {
  memoryCache.clear();
  inFlightRequests.clear();
}

export interface UseEpisodeSubtitlesOptions {
  videoTitle: string;
  videoYear?: string | null;
  currentEpisodeIndex: number;
  totalEpisodes: number;
  localEpisodeTitle?: string;
  variantEpisode?: number;
  enabled?: boolean;
}

/**
 * 通过弹幕服务 `/api/v2/search/episodes` 获取整部剧的分集标题列表（按片名缓存一次，切集零请求），
 * 并匹配出当前播放集的每集小标题，兜底回退采集源本地分集名。
 */
export function useEpisodeSubtitles({
  videoTitle,
  videoYear,
  currentEpisodeIndex,
  totalEpisodes,
  localEpisodeTitle,
  variantEpisode,
  enabled = true,
}: UseEpisodeSubtitlesOptions): {
  episodeSubtitle: string;
  danmuEpisodeSubtitle: string;
} {
  const queryTitle = videoTitle.trim();
  const shouldFetch = enabled && totalEpisodes > 1 && Boolean(queryTitle);

  const [fetchedState, setFetchedState] = useState<{
    key: string;
    animes: DanmuSearchAnimeGroup[];
  }>({ key: '', animes: [] });

  useEffect(() => {
    if (!shouldFetch) return;
    const key = normalizeCacheKey(queryTitle);
    let cancelled = false;

    fetchDanmuEpisodeGroups(queryTitle).then((animes) => {
      if (!cancelled) {
        setFetchedState({ key, animes });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [queryTitle, shouldFetch]);

  const activeAnimes = useMemo(() => {
    if (!shouldFetch) return [];
    return fetchedState.key === normalizeCacheKey(queryTitle)
      ? fetchedState.animes
      : [];
  }, [fetchedState, queryTitle, shouldFetch]);

  const danmuEpisodeSubtitle = useMemo(() => {
    if (activeAnimes.length === 0) return '';
    return matchEpisodeTitleFromDanmuAnimes(activeAnimes, {
      videoTitle: queryTitle,
      videoYear,
      episodeIndex: currentEpisodeIndex,
      localEpisodeTitle,
      variantEpisode,
    });
  }, [
    activeAnimes,
    queryTitle,
    videoYear,
    currentEpisodeIndex,
    localEpisodeTitle,
    variantEpisode,
  ]);

  const episodeSubtitle = useMemo(
    () =>
      resolvePlayerEpisodeSubtitle({
        videoTitle: queryTitle,
        episodeIndex: currentEpisodeIndex,
        localEpisodeName: localEpisodeTitle,
        danmuEpisodeSubtitle,
      }),
    [queryTitle, currentEpisodeIndex, localEpisodeTitle, danmuEpisodeSubtitle],
  );

  return {
    episodeSubtitle,
    danmuEpisodeSubtitle,
  };
}
