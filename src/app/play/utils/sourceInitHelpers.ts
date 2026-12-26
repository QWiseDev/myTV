import { cachedGet } from '@/lib/api-cache.client';
import {
  fuzzyMatchSources,
  matchesSourceLoosely,
  matchesSourceStrictly,
  normalizeSearchYear,
} from '@/lib/search-match';
import type { SearchResult } from '@/lib/types';
import { selectUsableImageUrl } from '@/lib/utils';

import {
  dedupeSources,
  hydrateSourceDetail,
  isSameSource,
  replaceSourceDetail,
  resolveDoubanId,
} from './sourceDetails';
import type { SourceInitHost } from './sourceInitPipeline';
import { sortSourcesByPriority } from './sourcePreference';
import { searchSourcesByTitle } from './sourceSearch';

export function buildSourceRouteSignature(params: {
  currentSource: string;
  currentId: string;
  fallbackSource?: string;
  fallbackId?: string;
  videoTitle: string;
  searchTitle: string;
  searchType: string;
}): string {
  return [
    params.currentSource,
    params.currentId,
    params.fallbackSource || '',
    params.fallbackId || '',
    params.videoTitle,
    params.searchTitle,
    params.searchType,
  ].join('\u0000');
}

export async function fetchSourceDetailById(
  source: string,
  id: string,
  options?: {
    videoTitle?: string;
    silent?: boolean;
    includeRelatedSources?: boolean;
    onError?: (err: unknown) => void;
  },
): Promise<SearchResult[]> {
  const silent = options?.silent === true;
  const includeRelatedSources = options?.includeRelatedSources === true;

  try {
    const detailData = await cachedGet<SearchResult>('/api/detail', {
      source,
      id,
    });

    if (!includeRelatedSources) {
      return [detailData];
    }

    try {
      const query = options?.videoTitle || detailData.title;
      if (query && query.trim()) {
        const { bestResults } = await searchSourcesByTitle({
          query,
          extraSearchParams: {
            mode: 'exact',
            title: query.trim(),
          },
          matchResult: (result) => matchesSourceLoosely(result.title, query),
          onVariantError: (variant, error) =>
            console.warn(`搜索变体 "${variant}" 失败:`, error),
        });

        if (bestResults.length > 0) {
          return dedupeSources([detailData, ...bestResults]);
        }
      }
    } catch (error) {
      console.warn('搜索其他源失败:', error);
    }

    return [detailData];
  } catch (error) {
    if (!silent) {
      options?.onError?.(error);
    }
    return [];
  }
}

export async function searchMatchingSources(params: {
  query: string;
  referenceTitle: string;
  year?: string;
  searchType?: string;
  group?: string;
  forSource?: string;
  excludeSource?: string;
}): Promise<SearchResult[]> {
  const {
    query,
    referenceTitle,
    year,
    searchType,
    group,
    forSource,
    excludeSource,
  } = params;
  const effectiveYear = normalizeSearchYear(year);
  const extraSearchParams: Record<string, string> = {
    mode: 'exact',
    title: referenceTitle,
  };
  if (effectiveYear) {
    extraSearchParams.year = effectiveYear;
  }
  if (searchType) {
    extraSearchParams.type = searchType;
  }
  if (group) {
    extraSearchParams.group = group;
  }
  if (forSource) {
    extraSearchParams.forSource = forSource;
  }

  const { allResults, bestResults } = await searchSourcesByTitle({
    query,
    minMatchesToStop: 1,
    extraSearchParams,
    matchResult: (result) =>
      (!excludeSource || result.source !== excludeSource) &&
      matchesSourceStrictly(result, {
        queryTitle: referenceTitle,
        year: effectiveYear,
        searchType,
      }),
    onVariantError: (variant, error) =>
      console.warn(`搜索变体 "${variant}" 失败:`, (error as Error)?.message),
  });

  if (bestResults.length > 0) {
    return bestResults;
  }

  const filteredCandidates = excludeSource
    ? allResults.filter((result) => result.source !== excludeSource)
    : allResults;

  return fuzzyMatchSources(filteredCandidates, referenceTitle, {
    year: effectiveYear,
    searchType,
  });
}

/**
 * 合并后台补齐的多源列表：
 * - 已有完整多源列表时保持既有顺序（避免换源后把当前源强行顶到第一行）；
 * - 首次补齐时优先源紧跟当前源之后置顶，并跳过同身份源以免覆盖已补全的 currentDetail。
 */
export function mergeEnrichedSources(
  existingSources: SearchResult[],
  currentDetail: SearchResult,
  searchedSources: SearchResult[],
): SearchResult[] | null {
  const otherSources = searchedSources.filter(
    (source) => !isSameSource(source, currentDetail),
  );
  if (otherSources.length === 0) return null;

  return existingSources.length > 1
    ? dedupeSources([
        ...replaceSourceDetail(existingSources, currentDetail),
        ...sortSourcesByPriority(otherSources),
      ])
    : dedupeSources([currentDetail, ...sortSourcesByPriority(otherSources)]);
}

/** 后台补全缺失 douban_id / poster 的详情信息（捕获异常避免未处理 rejection） */
export function hydrateMissingDetailInBackground(params: {
  detailData: SearchResult;
  resolvedDetail: SearchResult;
  resolvedTitle: string;
  resolvedYear: string;
  resolvedCover: string;
  resolvedDoubanId: number;
  fallbackSources: SearchResult[];
  fallbackDoubanId?: number;
  isActive: () => boolean;
  getHost: () => SourceInitHost;
  syncPlayUrl: (nextDoubanId: number) => void;
}): void {
  const {
    detailData,
    resolvedDetail,
    resolvedTitle,
    resolvedYear,
    resolvedCover,
    resolvedDoubanId,
    fallbackSources,
    fallbackDoubanId,
    isActive,
    getHost,
    syncPlayUrl,
  } = params;
  const targetSource = detailData.source;
  const targetId = detailData.id;

  void hydrateSourceDetail(
    detailData,
    (source, id) =>
      cachedGet<SearchResult>('/api/detail', {
        source,
        id,
      }),
    {
      onError: (error) =>
        console.warn('后台补全视频详情失败，继续使用搜索结果:', error),
    },
  )
    .then((hydrated) => {
      if (!isActive() || hydrated === detailData) return;
      const current = getHost();
      if (
        (current.currentSourceRef &&
          current.currentSourceRef.current !== targetSource) ||
        (current.currentIdRef && current.currentIdRef.current !== targetId)
      ) {
        return;
      }
      const nextDoubanId = resolveDoubanId(
        hydrated,
        current.videoDoubanIdRef.current || fallbackDoubanId || null,
      );
      const nextCover = selectUsableImageUrl(resolvedCover, hydrated.poster);
      const mergedDetail: SearchResult = {
        ...hydrated,
        title: resolvedTitle || hydrated.title,
        year: resolvedYear || hydrated.year,
        poster: nextCover || hydrated.poster,
        douban_id: nextDoubanId || hydrated.douban_id,
        episodes:
          resolvedDetail.episodes.length > 0
            ? resolvedDetail.episodes
            : hydrated.episodes,
      };
      if (nextDoubanId > 0 && nextDoubanId !== resolvedDoubanId) {
        current.setVideoDoubanId(nextDoubanId);
        syncPlayUrl(nextDoubanId);
      }
      if (nextCover && nextCover !== resolvedCover) {
        current.setVideoCover(nextCover);
      }
      current.setDetail(mergedDetail);
      const refList = current.availableSourcesRef?.current;
      const currentList =
        refList && refList.length > 0 ? refList : fallbackSources;
      const nextSources = replaceSourceDetail(currentList, mergedDetail);
      if (current.availableSourcesRef) {
        current.availableSourcesRef.current = nextSources;
      }
      current.setAvailableSources(nextSources);
    })
    .catch((error) => {
      console.warn('后台回填详情状态失败:', error);
    });
}
