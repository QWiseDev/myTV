import { dedupeInFlight } from '@/lib/dedupe-in-flight';
import type { DoubanCommentsResult } from '@/lib/types';

import {
  DOUBAN_CACHE_EXPIRE,
  DOUBAN_EMPTY_COMMENTS_EXPIRE,
  getDoubanCache,
  getDoubanCacheKey,
  setDoubanCache,
} from './transport';

export interface DoubanDetailsResult {
  code: number;
  message: string;
  data?: {
    id: string;
    title: string;
    poster: string;
    rate: string;
    year: string;
    directors?: string[];
    screenwriters?: string[];
    cast?: string[];
    genres?: string[];
    countries?: string[];
    languages?: string[];
    episodes?: number;
    episode_length?: number;
    first_aired?: string;
    plot_summary?: string;
    recommendations?: Array<{
      id: string;
      title: string;
      poster: string;
      rate: string;
    }>;
  };
}

export interface DoubanCommentsParams {
  id: string;
  start?: number;
  limit?: number;
  sort?: 'new_score' | 'time';
}

type CachedDoubanCommentsResult = Omit<DoubanCommentsResult, 'data'> & {
  data?: NonNullable<DoubanCommentsResult['data']> & {
    __empty_cache?: boolean;
    __cached_at?: number;
  };
};

const pendingDoubanDetailRequests = new Map<
  string,
  Promise<DoubanDetailsResult>
>();
const pendingDoubanCommentRequests = new Map<
  string,
  Promise<DoubanCommentsResult>
>();

/**
 * 获取豆瓣影片详细信息（含并发去重）
 */
export async function getDoubanDetails(
  id: string,
): Promise<DoubanDetailsResult> {
  const cacheKey = getDoubanCacheKey('details', { id });
  const cached = await getDoubanCache(cacheKey);
  if (cached) {
    const title = cached.data?.title;
    const poster = cached.data?.poster;
    const isValid =
      cached.code === 200 &&
      typeof title === 'string' &&
      title.trim().length > 0 &&
      typeof poster === 'string' &&
      poster.trim().length > 0;

    if (isValid) {
      return cached;
    }
  }

  return dedupeInFlight(
    pendingDoubanDetailRequests,
    cacheKey,
    async (): Promise<DoubanDetailsResult> => {
      try {
        const response = await fetch(
          `/api/douban/details?${new URLSearchParams({ id }).toString()}`,
        );

        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`HTTP error! Status: ${response.status}`);
        }

        const result = (await response.json()) as DoubanDetailsResult;

        if (
          result.code === 200 &&
          result.data &&
          typeof result.data.title === 'string' &&
          result.data.title.trim().length > 0 &&
          typeof result.data.poster === 'string' &&
          result.data.poster.trim().length > 0
        ) {
          await setDoubanCache(cacheKey, result, DOUBAN_CACHE_EXPIRE.details);
        }

        return result;
      } catch (error) {
        return {
          code: 500,
          message: `获取豆瓣详情失败: ${(error as Error).message}`,
        };
      }
    },
  );
}

/**
 * 获取豆瓣影片短评（含并发去重与空结果短时负缓存）
 */
export async function getDoubanComments(
  params: DoubanCommentsParams,
): Promise<DoubanCommentsResult> {
  const { id, start = 0, limit = 10, sort = 'new_score' } = params;

  if (!id) {
    return {
      code: 400,
      message: 'id 参数不能为空',
    };
  }
  if (limit < 1 || limit > 50) {
    return {
      code: 400,
      message: 'limit 必须在 1-50 之间',
    };
  }
  if (start < 0) {
    return {
      code: 400,
      message: 'start 不能小于 0',
    };
  }

  const cacheKey = getDoubanCacheKey('comments', { id, start, limit, sort });
  const cached = (await getDoubanCache(
    cacheKey,
  )) as CachedDoubanCommentsResult | null;
  if (cached && cached.code === 200) {
    const comments = cached.data?.comments;
    if (Array.isArray(comments)) {
      if (comments.length > 0) {
        return cached as DoubanCommentsResult;
      }

      const isEmptyCache = cached.data?.__empty_cache === true;
      const cachedAt = cached.data?.__cached_at;
      if (
        isEmptyCache &&
        typeof cachedAt === 'number' &&
        Date.now() - cachedAt <= DOUBAN_EMPTY_COMMENTS_EXPIRE * 1000
      ) {
        return cached as DoubanCommentsResult;
      }
    }
  }

  return dedupeInFlight(
    pendingDoubanCommentRequests,
    cacheKey,
    async (): Promise<DoubanCommentsResult> => {
      try {
        const query = new URLSearchParams({
          id,
          start: String(start),
          limit: String(limit),
          sort,
        });
        const response = await fetch(
          `/api/douban/comments?${query.toString()}`,
        );

        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`HTTP error! Status: ${response.status}`);
        }

        const result = (await response.json()) as DoubanCommentsResult;

        if (result.code === 200) {
          const comments = result.data?.comments;
          const commentCount = Array.isArray(comments) ? comments.length : 0;
          const expireSeconds =
            commentCount > 0
              ? DOUBAN_CACHE_EXPIRE.comments
              : DOUBAN_EMPTY_COMMENTS_EXPIRE;
          const resultToCache: CachedDoubanCommentsResult =
            commentCount > 0
              ? result
              : {
                  ...result,
                  data: {
                    ...(result.data || {
                      comments: [],
                      start,
                      limit,
                      count: 0,
                    }),
                    __empty_cache: true,
                    __cached_at: Date.now(),
                  },
                };
          await setDoubanCache(cacheKey, resultToCache, expireSeconds);
        }

        return result;
      } catch (error) {
        return {
          code: 500,
          message: `获取豆瓣短评失败: ${(error as Error).message}`,
        };
      }
    },
  );
}
