import type { MutableRefObject } from 'react';

import { cachedGet } from '@/lib/api-cache.client';
import { consumePlayHandoff } from '@/lib/play-handoff.client';
import {
  fuzzyMatchSources,
  matchesSourceLoosely,
  matchesSourceStrictly,
  normalizeSearchYear,
} from '@/lib/search-match';
import type { SearchResult } from '@/lib/types';
import { selectUsableImageUrl } from '@/lib/utils';

import { preconnectMediaUrl } from './mediaPreconnect';
import type { BasicDeviceInfo } from './playbackPrimitives';
import { syncPlayRouteUrl } from './playRouteUrl';
import {
  dedupeSources,
  findSourceByIdentity,
  hasValidDoubanId,
  hydrateSourceDetail,
  isSameSource,
  replaceSourceDetail,
  resolveDoubanId,
} from './sourceDetails';
import { preferBestSource, sortSourcesByPriority } from './sourcePreference';
import { searchSourcesByTitle } from './sourceSearch';
import type { SpeedTestProgress } from '../types';

function buildSourceRouteSignature(params: {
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

async function fetchSourceDetailById(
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

async function searchMatchingSources(params: {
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
function mergeEnrichedSources(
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

export interface SourceInitHost {
  currentSource: string;
  currentId: string;
  fallbackSource?: string;
  fallbackId?: string;
  videoTitle: string;
  searchTitle: string;
  fallbackTitle?: string;
  fallbackCover?: string;
  fallbackDoubanId?: number;
  searchType: string;
  routeYear?: string;
  routeDoubanId?: number | null;
  onRouteChangeReset?: () => void;
  optimizationEnabled: boolean;
  deviceInfo: BasicDeviceInfo;
  setCurrentSource: (source: string) => void;
  setCurrentId: (id: string) => void;
  setVideoTitle: (title: string) => void;
  setVideoYear: (year: string) => void;
  setVideoCover: (cover: string) => void;
  setVideoDoubanId: (doubanId: number) => void;
  videoTitleRef: MutableRefObject<string | undefined>;
  videoYearRef: MutableRefObject<string | undefined>;
  videoDoubanIdRef: MutableRefObject<number | null | undefined>;
  currentSourceRef?: MutableRefObject<string>;
  currentIdRef?: MutableRefObject<string>;
  detailRef?: MutableRefObject<SearchResult | null>;
  availableSourcesRef?: MutableRefObject<SearchResult[]>;
  setDetail: (detail: SearchResult | null) => void;
  setAvailableSources: (sources: SearchResult[]) => void;
  setCurrentEpisodeIndex: (index: number) => void;
  currentEpisodeIndexRef: MutableRefObject<number>;
  setLoading: (loading: boolean) => void;
  setError: (message: string | null) => void;
  setLoadingStage: (
    stage: 'searching' | 'preferring' | 'fetching' | 'ready' | undefined,
  ) => void;
  setLoadingMessage: (message: string) => void;
  setSourceSearchLoading: (loading: boolean) => void;
  setSourceSearchError: (message: string | null) => void;
  setSpeedTestProgress: (progress: SpeedTestProgress | null) => void;
  errorHandler: { handleError: (error: Error | unknown) => void };
}

interface SourceInitPipelineContext {
  getHost: () => SourceInitHost;
  isActive: () => boolean;
  appliedRouteSignatureRef: MutableRefObject<string | null>;
  sourceSearchLoaderRef: MutableRefObject<(() => Promise<boolean>) | null>;
  fallbackTitleRef: MutableRefObject<string | undefined>;
  fallbackCoverRef: MutableRefObject<string | undefined>;
  fallbackDoubanIdRef: MutableRefObject<number | undefined>;
  enrichPromiseRef?: MutableRefObject<Promise<boolean> | null>;
}

/**
 * 执行完整的播放源初始化管道（无 React 依赖）：
 * 1. 路由幂等检查 & 手动换源保护
 * 2. 显式 source/id 直连 → 站内聚合搜源 → 兜底源直连
 * 3. 可选测速优选 → 状态提交与地址栏同步
 * 4. 非阻塞后台多源补齐与元数据（douban_id / poster）回填
 */
export async function runSourceInitializationPipeline(
  ctx: SourceInitPipelineContext,
): Promise<void> {
  const {
    getHost,
    isActive,
    appliedRouteSignatureRef,
    sourceSearchLoaderRef,
    fallbackTitleRef,
    fallbackCoverRef,
    fallbackDoubanIdRef,
  } = ctx;

  const host = getHost();
  const {
    currentSource,
    currentId,
    fallbackSource,
    fallbackId,
    videoTitle,
    searchTitle,
    searchType,
    optimizationEnabled,
    deviceInfo,
  } = host;
  const handleError = host.errorHandler.handleError;

  const failInitialization = (error: Error | unknown) => {
    if (!isActive()) return;
    handleError(error);
    getHost().setError(error instanceof Error ? error.message : '初始化失败');
    getHost().setLoading(false);
  };

  const fetchDetail = async (
    source: string,
    id: string,
    options?: { silent?: boolean; includeRelatedSources?: boolean },
  ): Promise<SearchResult[]> => {
    try {
      return await fetchSourceDetailById(source, id, {
        videoTitle,
        silent: options?.silent,
        includeRelatedSources: options?.includeRelatedSources,
        onError: handleError,
      });
    } finally {
      if (isActive()) {
        getHost().setSourceSearchLoading(false);
      }
    }
  };

  const fetchSources = async (
    query: string,
    options?: {
      silent?: boolean;
      year?: string;
      referenceTitle?: string;
      group?: string;
      forSource?: string;
      excludeSource?: string;
    },
  ): Promise<SearchResult[]> => {
    const silent = options?.silent === true;
    try {
      const referenceTitle = (
        options?.referenceTitle ||
        videoTitle ||
        searchTitle ||
        query
      ).trim();
      return await searchMatchingSources({
        query,
        referenceTitle,
        year: options?.year ?? getHost().videoYearRef.current,
        searchType,
        group: options?.group,
        forSource: options?.forSource,
        excludeSource: options?.excludeSource,
      });
    } catch (err) {
      if (isActive() && !silent) {
        handleError(err);
        getHost().setSourceSearchError(
          err instanceof Error ? err.message : '搜索失败',
        );
      }
      return [];
    } finally {
      if (isActive()) {
        getHost().setSourceSearchLoading(false);
      }
    }
  };

  const enrichAvailableSources = async (
    currentDetail: SearchResult,
  ): Promise<boolean> => {
    if (ctx.enrichPromiseRef?.current) {
      return ctx.enrichPromiseRef.current;
    }

    const runEnrich = async (): Promise<boolean> => {
      const query = (
        searchTitle ||
        videoTitle ||
        currentDetail.title ||
        ''
      ).trim();
      if (!query) return false;

      const referenceTitle = (
        currentDetail.title ||
        videoTitle ||
        searchTitle ||
        query
      ).trim();
      const effectiveYear = normalizeSearchYear(
        currentDetail.year || getHost().videoYearRef.current,
      );
      const isAdultDetail = currentDetail.adult === true;

      getHost().setSourceSearchLoading(true);
      const searchedSources = await fetchSources(query, {
        silent: true,
        year: effectiveYear,
        referenceTitle,
        ...(isAdultDetail
          ? {
              group: 'adult',
              forSource: currentDetail.source,
              excludeSource: currentDetail.source,
            }
          : {}),
      });
      if (!isActive() || searchedSources.length === 0) return false;

      const mergedSources = mergeEnrichedSources(
        getHost().availableSourcesRef?.current || [],
        currentDetail,
        searchedSources,
      );
      if (mergedSources) {
        if (getHost().availableSourcesRef) {
          getHost().availableSourcesRef!.current = mergedSources;
        }
        getHost().setAvailableSources(mergedSources);
        return true;
      }
      return false;
    };

    const promise = runEnrich().finally(() => {
      if (ctx.enrichPromiseRef?.current === promise) {
        ctx.enrichPromiseRef.current = null;
      }
    });
    if (ctx.enrichPromiseRef) {
      ctx.enrichPromiseRef.current = promise;
    }
    return promise;
  };

  try {
    const routeSignature = buildSourceRouteSignature({
      currentSource,
      currentId,
      fallbackSource,
      fallbackId,
      videoTitle,
      searchTitle,
      searchType,
    });
    const currentDetail = host.detailRef?.current;
    const routeAlreadyApplied =
      Boolean(currentSource && currentId) &&
      host.currentSourceRef?.current === currentSource &&
      host.currentIdRef?.current === currentId &&
      Boolean(
        currentDetail &&
        findSourceByIdentity([currentDetail], {
          source: currentSource,
          id: currentId,
        }),
      );

    if (routeAlreadyApplied && currentDetail) {
      appliedRouteSignatureRef.current = routeSignature;
      sourceSearchLoaderRef.current = () =>
        enrichAvailableSources(currentDetail);
      host.setLoading(false);
      return;
    }

    const userHasSwitchedSourceOnSameRoute =
      appliedRouteSignatureRef.current !== null &&
      appliedRouteSignatureRef.current === routeSignature &&
      Boolean(
        host.currentSourceRef?.current &&
        host.currentIdRef?.current &&
        currentDetail &&
        (host.currentSourceRef.current !== currentSource ||
          host.currentIdRef.current !== currentId),
      );

    if (userHasSwitchedSourceOnSameRoute && currentDetail) {
      sourceSearchLoaderRef.current = () =>
        enrichAvailableSources(currentDetail);
      host.setLoading(false);
      return;
    }

    if (
      !currentSource &&
      !currentId &&
      !fallbackSource &&
      !fallbackId &&
      !videoTitle &&
      !searchTitle
    ) {
      failInitialization(new Error('缺少必要参数'));
      return;
    }

    const isNavigatingToNewRoute =
      appliedRouteSignatureRef.current !== null &&
      appliedRouteSignatureRef.current !== routeSignature;
    if (isNavigatingToNewRoute) {
      host.onRouteChangeReset?.();
      host.currentEpisodeIndexRef.current = 0;
      host.setCurrentEpisodeIndex(0);
      host.videoTitleRef.current = videoTitle || '';
      host.videoYearRef.current = host.routeYear || '';
      host.videoDoubanIdRef.current = host.routeDoubanId || null;
    }

    appliedRouteSignatureRef.current = routeSignature;
    host.setLoading(true);
    host.setError(null);
    host.setLoadingStage(currentSource && currentId ? 'fetching' : 'searching');
    host.setLoadingMessage(
      currentSource && currentId ? '正在获取剧集信息' : '正在匹配高清播放线路',
    );

    const hasExplicitSource = Boolean(currentSource && currentId);
    const handoff = consumePlayHandoff({
      source: currentSource,
      id: currentId,
      title: videoTitle || searchTitle,
      year: host.routeYear,
    });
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
        const providedSourceDetail = await fetchDetail(
          currentSource,
          currentId,
          {
            silent: true,
            includeRelatedSources: false,
          },
        );
        if (!isActive()) return;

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
        const query = searchTitle || videoTitle;
        if (query.trim()) {
          getHost().setSourceSearchLoading(true);
          sourcesInfo = await fetchSources(query, {
            forSource: hasExplicitSource ? currentSource : undefined,
            excludeSource: hasExplicitSource ? currentSource : undefined,
          });
          sourcesInfo = sortSourcesByPriority(sourcesInfo);
        }
        if (!isActive()) return;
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
      if (!isActive()) return;
      const playableFallback = fallbackDetail.filter(
        (item) => Array.isArray(item.episodes) && item.episodes.length > 0,
      );
      if (playableFallback.length > 0) {
        sourcesInfo = playableFallback;
        usedFallbackDetail = true;
      }
    }

    if (sourcesInfo.length === 0) {
      failInitialization(new Error('未找到匹配结果'));
      return;
    }

    const initialHost = getHost();
    if (initialHost.availableSourcesRef) {
      initialHost.availableSourcesRef.current = sourcesInfo;
    }
    initialHost.setAvailableSources(sourcesInfo);

    let detailData: SearchResult = sourcesInfo[0];
    if (hasExplicitSource && !ignoreProvidedSource) {
      const target = findSourceByIdentity(sourcesInfo, {
        source: currentSource,
        id: currentId,
      });
      if (target) {
        detailData = target;
      } else {
        failInitialization(new Error('未找到匹配结果'));
        return;
      }
    }

    if (
      (!hasExplicitSource || ignoreProvidedSource) &&
      !usedFallbackDetail &&
      optimizationEnabled
    ) {
      getHost().setLoadingStage('preferring');
      getHost().setLoadingMessage('正在优选流畅线路');

      detailData = await preferBestSource(sourcesInfo, {
        deviceInfo,
        setSpeedTestProgress: getHost().setSpeedTestProgress,
        episodeIndex: getHost().currentEpisodeIndexRef.current,
      });
      if (!isActive()) return;
    }

    const alreadyFetchedDetail =
      ((hasExplicitSource && !ignoreProvidedSource) || usedFallbackDetail) &&
      !usedHandoff;
    const latest = getHost();

    latest.setCurrentSource(detailData.source);
    latest.setCurrentId(detailData.id);
    const resolvedTitle =
      detailData.title ||
      latest.videoTitleRef.current ||
      videoTitle ||
      fallbackTitleRef.current ||
      searchTitle ||
      '';
    const resolvedYear = detailData.year || latest.videoYearRef.current || '';
    const resolvedCover = selectUsableImageUrl(
      fallbackCoverRef.current,
      detailData.poster,
    );

    latest.setVideoYear(resolvedYear);
    latest.setVideoTitle(resolvedTitle);
    latest.setVideoCover(resolvedCover);
    const resolvedDoubanId = resolveDoubanId(
      detailData,
      latest.videoDoubanIdRef.current || fallbackDoubanIdRef.current || null,
    );
    const resolvedDetail: SearchResult = {
      ...detailData,
      title: resolvedTitle,
      year: resolvedYear,
      poster: resolvedCover || detailData.poster,
      douban_id: resolvedDoubanId || detailData.douban_id,
    };

    const targetEpisodeIndex =
      latest.currentEpisodeIndexRef.current >= resolvedDetail.episodes.length
        ? 0
        : latest.currentEpisodeIndexRef.current;

    preconnectMediaUrl(resolvedDetail.episodes[targetEpisodeIndex]);

    latest.setVideoDoubanId(resolvedDoubanId);
    latest.setDetail(resolvedDetail);
    sourceSearchLoaderRef.current = () =>
      enrichAvailableSources(resolvedDetail);
    // 改用按需搜源：显式 source+id 进入后不主动后台扫全站源，
    // 仅在用户点击「换源」tab 或播放失败触发自动容灾时才调用 loadAvailableSources()
    if (
      latest.currentEpisodeIndexRef.current >= resolvedDetail.episodes.length
    ) {
      latest.setCurrentEpisodeIndex(0);
    }

    const syncPlayUrl = (nextDoubanId: number) => {
      syncPlayRouteUrl({
        source: resolvedDetail.source,
        id: resolvedDetail.id,
        title: resolvedTitle,
        year: resolvedYear,
        doubanId: nextDoubanId,
      });
    };

    syncPlayUrl(resolvedDoubanId);

    latest.setLoadingStage('ready');
    latest.setLoadingMessage('线路已就绪，即将开播');

    if (isActive()) {
      latest.setLoading(false);
    }

    if (!alreadyFetchedDetail && !hasValidDoubanId(resolvedDetail)) {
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
      ).then((hydrated) => {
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
          current.videoDoubanIdRef.current ||
            fallbackDoubanIdRef.current ||
            null,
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
          refList && refList.length > 0 ? refList : sourcesInfo;
        const nextSources = replaceSourceDetail(currentList, mergedDetail);
        if (current.availableSourcesRef) {
          current.availableSourcesRef.current = nextSources;
        }
        current.setAvailableSources(nextSources);
      });
    }
  } catch (error) {
    if (!isActive()) return;
    console.error('初始化失败:', error);
    failInitialization(error);
  }
}
