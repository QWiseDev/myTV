import { aiCacheDigest } from '@/lib/ai-agent/request.server';
import type { WebSearchResultItem } from '@/lib/ai-agent/types';
import { db } from '@/lib/db';

import { searchDoubanMedia } from './media-search/douban-media.server';
import { searchTmdbMedia } from './media-search/tmdb-media.server';
import {
  type DoubanMediaSummary,
  type MediaSearchParams,
  type MediaSearchResponse,
  mediaSearchSignal,
  normalizeMediaQuery,
  type TmdbMediaSummary,
} from './media-search/types';

export type {
  DoubanMediaSummary,
  MediaSearchParams,
  MediaSearchResponse,
  TmdbMediaSummary,
};
export { normalizeMediaQuery };

const MEDIA_CACHE_TTL_SECONDS = 1800;

/**
 * 聚合检索豆瓣（评分、简介、演职员、热门短评）与 TMDB（中文详情、角色表、分集简介、演员作品）。
 */
export function performMediaSearch(
  params: MediaSearchParams,
  signal?: AbortSignal,
): Promise<MediaSearchResponse> {
  return mediaSearchSignal.run(signal, () => performMediaSearchInner(params));
}

async function performMediaSearchInner(
  params: MediaSearchParams,
): Promise<MediaSearchResponse> {
  const rawQuery = (params.query || '').trim().slice(0, 120);
  const { variants, inferredYear } = normalizeMediaQuery(rawQuery, params.year);
  const doubanId =
    typeof params.doubanId === 'number' && params.doubanId > 0
      ? Math.floor(params.doubanId)
      : undefined;
  const includeComments = params.includeComments === true;

  if (!doubanId && variants.length === 0) {
    return {
      query: rawQuery,
      douban: null,
      tmdb: { configured: false },
      results: [],
      error: '缺少查询词 query 或 doubanId',
    };
  }

  const cacheKeyRaw = JSON.stringify({
    q: variants[0] || '',
    id: doubanId || 0,
    y: inferredYear || '',
    t: params.mediaType || 'auto',
    s: params.seasonNumber || 0,
    e: params.episodeNumber || 0,
    c: includeComments,
  });
  const cacheKey = `ai-agent-media-search-${aiCacheDigest(cacheKeyRaw)}`;

  try {
    const cached = (await db.getCache(cacheKey)) as MediaSearchResponse | null;
    if (cached && (cached.douban || cached.tmdb?.id)) {
      return { ...cached, cached: true };
    }
  } catch {
    // 忽略缓存读取异常
  }

  const [douban, tmdb] = await Promise.all([
    params.mediaType === 'person'
      ? Promise.resolve(null)
      : searchDoubanMedia(variants, {
          doubanId,
          year: inferredYear,
          mediaType: params.mediaType,
          includeComments,
        }),
    variants.length > 0
      ? searchTmdbMedia(variants, {
          year: inferredYear,
          mediaType: params.mediaType,
          seasonNumber: params.seasonNumber,
          episodeNumber: params.episodeNumber,
        })
      : Promise.resolve<TmdbMediaSummary>({ configured: false }),
  ]);

  const citations: WebSearchResultItem[] = [];
  if (douban?.url) {
    citations.push({
      title: `${douban.title}${douban.year ? ` (${douban.year})` : ''} - 豆瓣`,
      url: douban.url,
      snippet: douban.intro || '',
      source: 'douban',
    });
  }
  if (tmdb.url && tmdb.title) {
    citations.push({
      title: `${tmdb.title}${tmdb.year ? ` (${tmdb.year})` : ''} - TMDB`,
      url: tmdb.url,
      snippet: tmdb.overview || tmdb.person?.biography || '',
      source: 'tmdb',
    });
  }

  const response: MediaSearchResponse = {
    query: rawQuery || douban?.title || '',
    douban,
    tmdb,
    results: citations,
    ...(!douban && !tmdb.id
      ? { error: '未在豆瓣或 TMDB 找到匹配的影视/人物词条' }
      : {}),
  };

  if (douban || tmdb.id) {
    try {
      await db.setCache(cacheKey, response, MEDIA_CACHE_TTL_SECONDS);
    } catch {
      // 忽略缓存写入异常
    }
  }

  return response;
}
