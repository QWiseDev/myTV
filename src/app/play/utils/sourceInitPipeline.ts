import type { MutableRefObject } from 'react';

import { consumePlayHandoff } from '@/lib/play-handoff.client';
import { normalizeSearchYear } from '@/lib/search-match';
import type { SearchResult } from '@/lib/types';
import { selectUsableImageUrl } from '@/lib/utils';

import { preconnectMediaUrl } from './mediaPreconnect';
import type { BasicDeviceInfo } from './playbackPrimitives';
import { syncPlayRouteUrl } from './playRouteUrl';
import {
  findSourceByIdentity,
  hasValidDoubanId,
  resolveDoubanId,
} from './sourceDetails';
import { resolveInitialSourceCandidates } from './sourceInitDiscovery';
import {
  buildSourceRouteSignature,
  fetchSourceDetailById,
  hydrateMissingDetailInBackground,
  mergeEnrichedSources,
  searchMatchingSources,
} from './sourceInitHelpers';
import { preferBestSource } from './sourcePreference';
import type { SpeedTestProgress } from '../types';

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
 * 2. 五级片源发现瀑布流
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

    const discovery = await resolveInitialSourceCandidates({
      hasExplicitSource,
      currentSource,
      currentId,
      fallbackSource,
      fallbackId,
      searchQuery: searchTitle || videoTitle,
      handoff,
      isActive,
      setSourceSearchLoading: (loading) =>
        getHost().setSourceSearchLoading(loading),
      fetchDetail,
      fetchSources,
    });
    if (discovery.aborted) return;

    const {
      sourcesInfo,
      ignoreProvidedSource,
      usedFallbackDetail,
      usedHandoff,
    } = discovery;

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
      hydrateMissingDetailInBackground({
        detailData,
        resolvedDetail,
        resolvedTitle,
        resolvedYear,
        resolvedCover,
        resolvedDoubanId,
        fallbackSources: sourcesInfo,
        fallbackDoubanId: fallbackDoubanIdRef.current,
        isActive,
        getHost,
        syncPlayUrl,
      });
    }
  } catch (error) {
    if (!isActive()) return;
    console.error('初始化失败:', error);
    failInitialization(error);
  }
}
