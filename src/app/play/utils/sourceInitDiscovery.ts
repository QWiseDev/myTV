import type { PlayHandoffEntry } from '@/lib/play-handoff.client';
import type { SearchResult } from '@/lib/types';

import { dedupeSources } from './sourceDetails';
import { sortSourcesByPriority } from './sourcePreference';

export interface InitialSourceDiscoveryResult {
  sourcesInfo: SearchResult[];
  ignoreProvidedSource: boolean;
  usedFallbackDetail: boolean;
  usedHandoff: boolean;
  aborted?: boolean;
}

/**
 * 五级片源发现瀑布流：
 * 1. 显式 source/id 的 handoff.detail
 * 2. 显式 source/id 的 /api/detail 直连
 * 3. 无显式源时的 handoff.sources
 * 4. 站内标题聚合搜索
 * 5. 兜底 fallbackSource/fallbackId 直连
 */
export async function resolveInitialSourceCandidates(params: {
  hasExplicitSource: boolean;
  currentSource: string;
  currentId: string;
  fallbackSource?: string;
  fallbackId?: string;
  searchQuery: string;
  handoff: Omit<PlayHandoffEntry, 'expiresAt'> | null;
  isActive: () => boolean;
  setSourceSearchLoading: (loading: boolean) => void;
  fetchDetail: (
    source: string,
    id: string,
    options?: { silent?: boolean; includeRelatedSources?: boolean },
  ) => Promise<SearchResult[]>;
  fetchSources: (
    query: string,
    options?: {
      silent?: boolean;
      year?: string;
      referenceTitle?: string;
      group?: string;
      forSource?: string;
      excludeSource?: string;
    },
  ) => Promise<SearchResult[]>;
}): Promise<InitialSourceDiscoveryResult> {
  const {
    hasExplicitSource,
    currentSource,
    currentId,
    fallbackSource,
    fallbackId,
    searchQuery,
    handoff,
    isActive,
    setSourceSearchLoading,
    fetchDetail,
    fetchSources,
  } = params;

  let sourcesInfo: SearchResult[] = [];
  let ignoreProvidedSource = false;
  let usedFallbackDetail = false;
  let usedHandoff = false;

  if (hasExplicitSource) {
    const handoffDetail =
      handoff?.detail &&
      handoff.detail.source === currentSource &&
      handoff.detail.id === currentId &&
      Array.isArray(handoff.detail.episodes) &&
      handoff.detail.episodes.length > 0
        ? handoff.detail
        : null;

    if (handoffDetail) {
      const handoffRelated = (handoff?.sources || []).filter(
        (item) => Array.isArray(item.episodes) && item.episodes.length > 0,
      );
      sourcesInfo =
        handoffRelated.length > 1
          ? dedupeSources([
              handoffDetail,
              ...sortSourcesByPriority(handoffRelated),
            ])
          : [handoffDetail];
      usedHandoff = true;
    } else {
      const providedSourceDetail = await fetchDetail(currentSource, currentId, {
        silent: true,
        includeRelatedSources: false,
      });
      if (!isActive()) {
        return {
          sourcesInfo: [],
          ignoreProvidedSource,
          usedFallbackDetail,
          usedHandoff,
          aborted: true,
        };
      }

      const playableProvided = providedSourceDetail.filter(
        (item) => Array.isArray(item.episodes) && item.episodes.length > 0,
      );
      if (playableProvided.length > 0) {
        sourcesInfo = playableProvided;
      } else {
        ignoreProvidedSource = true;
        console.warn('提供的 source/id 不可用，退回站内搜索结果', {
          source: currentSource,
          id: currentId,
        });
      }
    }
  }

  if (sourcesInfo.length === 0) {
    const handoffSources = (handoff?.sources || []).filter(
      (item) => Array.isArray(item.episodes) && item.episodes.length > 0,
    );
    if (!hasExplicitSource && handoffSources.length > 0) {
      sourcesInfo = sortSourcesByPriority(handoffSources);
      usedHandoff = true;
    } else {
      if (searchQuery.trim()) {
        setSourceSearchLoading(true);
        sourcesInfo = await fetchSources(searchQuery, {
          forSource: hasExplicitSource ? currentSource : undefined,
          excludeSource: hasExplicitSource ? currentSource : undefined,
        });
        sourcesInfo = sortSourcesByPriority(sourcesInfo);
      }
      if (!isActive()) {
        return {
          sourcesInfo: [],
          ignoreProvidedSource,
          usedFallbackDetail,
          usedHandoff,
          aborted: true,
        };
      }
    }
  }

  if (
    sourcesInfo.length === 0 &&
    !hasExplicitSource &&
    fallbackSource &&
    fallbackId
  ) {
    const fallbackDetail = await fetchDetail(fallbackSource, fallbackId, {
      silent: true,
      includeRelatedSources: false,
    });
    if (!isActive()) {
      return {
        sourcesInfo: [],
        ignoreProvidedSource,
        usedFallbackDetail,
        usedHandoff,
        aborted: true,
      };
    }
    const playableFallback = fallbackDetail.filter(
      (item) => Array.isArray(item.episodes) && item.episodes.length > 0,
    );
    if (playableFallback.length > 0) {
      sourcesInfo = playableFallback;
      usedFallbackDetail = true;
    }
  }

  return {
    sourcesInfo,
    ignoreProvidedSource,
    usedFallbackDetail,
    usedHandoff,
  };
}
