'use client';

import { MutableRefObject, useCallback, useEffect, useRef } from 'react';

import { cachedGet } from '@/lib/api-cache.client';
import { replacePlayPageUrl } from '@/lib/play-navigation';
import type { SearchResult } from '@/lib/types';
import { selectUsableImageUrl } from '@/lib/utils';

import { SpeedTestProgress } from '../types';
import { preconnectMediaUrl } from '../utils/mediaPreconnect';
import {
  dedupeSources,
  findSourceByIdentity,
  hasValidDoubanId,
  hydrateSourceDetail,
  isSameSource,
  replaceSourceDetail,
  resolveDoubanId,
} from '../utils/sourceDetails';
import {
  preferBestSource,
  sortSourcesByPriority,
} from '../utils/sourcePreference';
import {
  fuzzyMatchSources,
  matchesSourceLoosely,
  matchesSourceStrictly,
  normalizeSearchYear,
  searchSourcesByTitle,
} from '../utils/sourceSearch';

interface DeviceInfo {
  userAgent: string;
  isIOS: boolean;
  isIOS13: boolean;
  isMobile: boolean;
  isTablet?: boolean;
}

export interface UseSourceInitializationParams {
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
  needPreferRef?: MutableRefObject<boolean>;
  optimizationEnabled: boolean;
  deviceInfo: DeviceInfo;
  setNeedPrefer: (value: boolean) => void;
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

export interface UseSourceInitializationResult {
  loadAvailableSources: () => Promise<boolean>;
}

export function useSourceInitialization({
  currentSource,
  currentId,
  fallbackSource,
  fallbackId,
  videoTitle,
  searchTitle,
  fallbackTitle,
  fallbackCover,
  fallbackDoubanId,
  searchType,
  optimizationEnabled,
  deviceInfo,
  setNeedPrefer,
  setCurrentSource,
  setCurrentId,
  setVideoTitle,
  setVideoYear,
  setVideoCover,
  setVideoDoubanId,
  videoTitleRef,
  videoYearRef,
  videoDoubanIdRef,
  currentSourceRef,
  currentIdRef,
  detailRef,
  availableSourcesRef,
  setDetail,
  setAvailableSources,
  setCurrentEpisodeIndex,
  currentEpisodeIndexRef,
  setLoading,
  setError,
  setLoadingStage,
  setLoadingMessage,
  setSourceSearchLoading,
  setSourceSearchError,
  setSpeedTestProgress,
  errorHandler,
}: UseSourceInitializationParams): UseSourceInitializationResult {
  const latestRequestRef = useRef(0);
  const sourceSearchLoaderRef = useRef<(() => Promise<void>) | null>(null);
  // 记录已消费过的外部路由参数签名：用于区分“旧路由参数下非路由依赖重跑”与“跨片客户端路由导航”
  const appliedRouteSignatureRef = useRef<string | null>(null);
  const handleError = errorHandler.handleError;
  // 异步到达的播放记录兜底字段存 ref：避免 playRecords 晚到时中断首轮 /api/detail 或重复全源搜索
  const fallbackTitleRef = useRef(fallbackTitle);
  const fallbackCoverRef = useRef(fallbackCover);
  const fallbackDoubanIdRef = useRef(fallbackDoubanId);
  fallbackTitleRef.current = fallbackTitle;
  fallbackCoverRef.current = fallbackCover;
  fallbackDoubanIdRef.current = fallbackDoubanId;

  const loadAvailableSources = useCallback(async () => {
    if (!sourceSearchLoaderRef.current) {
      return false;
    }
    await sourceSearchLoaderRef.current();
    return true;
  }, []);

  useEffect(() => {
    const requestId = ++latestRequestRef.current;
    const isActive = () => latestRequestRef.current === requestId;
    const getErrorMessage = (error: Error | unknown) =>
      error instanceof Error ? error.message : '初始化失败';
    const failInitialization = (error: Error | unknown) => {
      if (!isActive()) return;
      handleError(error);
      setError(getErrorMessage(error));
      setLoading(false);
    };

    const fetchSourceDetail = async (
      source: string,
      id: string,
      options?: { silent?: boolean; includeRelatedSources?: boolean },
    ): Promise<SearchResult[]> => {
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
          const query = videoTitle || detailData.title;
          if (query && query.trim()) {
            const { bestResults } = await searchSourcesByTitle({
              query,
              extraSearchParams: {
                mode: 'exact',
                title: query.trim(),
              },
              matchResult: (result) =>
                matchesSourceLoosely(result.title, query),
              onVariantError: (variant, error) =>
                console.warn(`搜索变体 "${variant}" 失败:`, error),
            });

            if (bestResults.length > 0) {
              const combined = [detailData, ...bestResults];
              const uniqueSources = dedupeSources(combined);

              return uniqueSources;
            }
          }
        } catch (e) {
          console.warn('搜索其他源失败:', e);
        }

        return [detailData];
      } catch (err) {
        if (!silent) {
          handleError(err);
        }
        return [];
      } finally {
        if (isActive()) {
          setSourceSearchLoading(false);
        }
      }
    };

    const fetchSourcesData = async (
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
        const effectiveYear = normalizeSearchYear(
          options?.year ?? videoYearRef.current,
        );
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
        if (options?.group) {
          extraSearchParams.group = options.group;
        }
        if (options?.forSource) {
          extraSearchParams.forSource = options.forSource;
        }
        const { allResults, bestResults } = await searchSourcesByTitle({
          query,
          minMatchesToStop: 1,
          extraSearchParams,
          matchResult: (result) =>
            (!options?.excludeSource ||
              result.source !== options.excludeSource) &&
            matchesSourceStrictly(result, {
              queryTitle: referenceTitle,
              year: effectiveYear,
              searchType,
            }),
          onVariantError: (variant, error) =>
            console.warn(
              `搜索变体 "${variant}" 失败:`,
              (error as Error)?.message,
            ),
        });

        let finalResults = bestResults;

        if (bestResults.length === 0) {
          const filteredCandidates = options?.excludeSource
            ? allResults.filter(
                (result) => result.source !== options.excludeSource,
              )
            : allResults;
          finalResults = fuzzyMatchSources(filteredCandidates, referenceTitle, {
            year: effectiveYear,
            searchType,
          });
        }

        return finalResults;
      } catch (err) {
        if (isActive() && !silent) {
          handleError(err);
          setSourceSearchError(err instanceof Error ? err.message : '搜索失败');
        }
        return [];
      } finally {
        if (isActive()) {
          setSourceSearchLoading(false);
        }
      }
    };

    const enrichAvailableSources = async (currentDetail: SearchResult) => {
      const query = (
        searchTitle ||
        videoTitle ||
        currentDetail.title ||
        ''
      ).trim();
      if (!query) return;

      const referenceTitle = (
        currentDetail.title ||
        videoTitle ||
        searchTitle ||
        query
      ).trim();
      const effectiveYear = normalizeSearchYear(
        currentDetail.year || videoYearRef.current,
      );
      const isAdultDetail = currentDetail.adult === true;

      setSourceSearchLoading(true);
      const searchedSources = await fetchSourcesData(query, {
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
      if (!isActive() || searchedSources.length === 0) return;

      const otherSources = searchedSources.filter(
        (source) => !isSameSource(source, currentDetail),
      );
      if (otherSources.length === 0) return;

      // 已有完整多源列表时保持既有顺序（避免换源后把当前源强行顶到第一行）；
      // 首次补齐时优先源紧跟当前源之后置顶，并跳过同身份源以免覆盖已补全的 currentDetail。
      const existingSources = availableSourcesRef?.current || [];
      const mergedSources =
        existingSources.length > 1
          ? dedupeSources([
              ...replaceSourceDetail(existingSources, currentDetail),
              ...sortSourcesByPriority(otherSources),
            ])
          : dedupeSources([
              currentDetail,
              ...sortSourcesByPriority(otherSources),
            ]);
      setAvailableSources(mergedSources);
    };

    const initAll = async () => {
      try {
        const routeSignature = [
          currentSource,
          currentId,
          fallbackSource || '',
          fallbackId || '',
          videoTitle,
          searchTitle,
          searchType,
        ].join('\u0000');
        const currentDetail = detailRef?.current;
        const routeAlreadyApplied =
          Boolean(currentSource && currentId) &&
          currentSourceRef?.current === currentSource &&
          currentIdRef?.current === currentId &&
          Boolean(
            currentDetail &&
            findSourceByIdentity([currentDetail], {
              source: currentSource,
              id: currentId,
            }),
          );

        const hasPopulatedSourceList =
          (availableSourcesRef?.current?.length ?? 0) > 1;

        if (routeAlreadyApplied && currentDetail) {
          appliedRouteSignatureRef.current = routeSignature;
          sourceSearchLoaderRef.current = () =>
            enrichAvailableSources(currentDetail);
          setLoading(false);
          if (!hasPopulatedSourceList) {
            void enrichAvailableSources(currentDetail);
          }
          return;
        }

        // 🩹 修复：用户手动换源后，ref 中的 source/id 已经被
        // handleSourceChange 更新，但若 routeParams 未感知 replaceState 的变化仍停留在旧值，
        // 且 effect 因其他非路由依赖重新执行时，跳过以旧 routeParams 重新初始化。
        // 注意：必须校验 routeSignature 与上次已应用的路由签名相同；若外部通过
        // router.push('/play?...') 导航到了另一部影片（routeSignature 已变），则必须正常重新初始化。
        const userHasSwitchedSourceOnSameRoute =
          appliedRouteSignatureRef.current !== null &&
          appliedRouteSignatureRef.current === routeSignature &&
          Boolean(
            currentSourceRef?.current &&
            currentIdRef?.current &&
            currentDetail &&
            (currentSourceRef.current !== currentSource ||
              currentIdRef.current !== currentId),
          );

        if (userHasSwitchedSourceOnSameRoute && currentDetail) {
          sourceSearchLoaderRef.current = () =>
            enrichAvailableSources(currentDetail);
          setLoading(false);
          if (!hasPopulatedSourceList) {
            void enrichAvailableSources(currentDetail);
          }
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
        appliedRouteSignatureRef.current = routeSignature;
        setLoading(true);
        setError(null);
        setLoadingStage(currentSource && currentId ? 'fetching' : 'searching');
        setLoadingMessage(
          currentSource && currentId
            ? '正在获取剧集信息'
            : '正在匹配高清播放线路',
        );

        // 链接显式指定了 source + id 时，无论是否携带 prefer=true，都优先直连该源
        const hasExplicitSource = Boolean(currentSource && currentId);
        let sourcesInfo: SearchResult[] = [];
        let ignoreProvidedSource = false;
        let usedFallbackDetail = false;

        if (hasExplicitSource) {
          const providedSourceDetail = await fetchSourceDetail(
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

        if (sourcesInfo.length === 0) {
          const query = searchTitle || videoTitle;
          if (query.trim()) {
            setSourceSearchLoading(true);
            sourcesInfo = await fetchSourcesData(query, {
              forSource: hasExplicitSource ? currentSource : undefined,
              excludeSource: hasExplicitSource ? currentSource : undefined,
            });
            // 优先源置顶：测速优选只探测前列源，置顶可提高优质源命中率
            sourcesInfo = sortSourcesByPriority(sourcesInfo);
          }
          if (!isActive()) return;
        }

        // 访客首页等聚合入口不固定来源：跨源搜索无匹配时，按附带的兜底源（fsource/fid）直连
        if (
          sourcesInfo.length === 0 &&
          !hasExplicitSource &&
          fallbackSource &&
          fallbackId
        ) {
          const fallbackDetail = await fetchSourceDetail(
            fallbackSource,
            fallbackId,
            {
              silent: true,
              includeRelatedSources: false,
            },
          );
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

        setAvailableSources(sourcesInfo);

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
          setLoadingStage('preferring');
          setLoadingMessage('正在优选流畅线路');

          detailData = await preferBestSource(sourcesInfo, {
            deviceInfo,
            setSpeedTestProgress,
            episodeIndex: currentEpisodeIndexRef.current,
          });
          if (!isActive()) return;
        }

        const alreadyFetchedDetail =
          (hasExplicitSource && !ignoreProvidedSource) || usedFallbackDetail;

        setNeedPrefer(false);
        setCurrentSource(detailData.source);
        setCurrentId(detailData.id);
        const resolvedTitle =
          detailData.title ||
          videoTitleRef.current ||
          videoTitle ||
          fallbackTitleRef.current ||
          searchTitle ||
          '';
        const resolvedYear = detailData.year || videoYearRef.current || '';
        const resolvedCover = selectUsableImageUrl(
          fallbackCoverRef.current,
          detailData.poster,
        );

        setVideoYear(resolvedYear);
        setVideoTitle(resolvedTitle);
        setVideoCover(resolvedCover);
        const resolvedDoubanId = resolveDoubanId(
          detailData,
          videoDoubanIdRef.current || fallbackDoubanIdRef.current || null,
        );
        const resolvedDetail: SearchResult = {
          ...detailData,
          title: resolvedTitle,
          year: resolvedYear,
          poster: resolvedCover || detailData.poster,
          douban_id: resolvedDoubanId || detailData.douban_id,
        };

        const targetEpisodeIndex =
          currentEpisodeIndexRef.current >= resolvedDetail.episodes.length
            ? 0
            : currentEpisodeIndexRef.current;

        // 抢在播放器挂载前对即将起播的媒体 CDN 域名做 preconnect，缩短首帧 TTFB
        preconnectMediaUrl(resolvedDetail.episodes[targetEpisodeIndex]);

        setVideoDoubanId(resolvedDoubanId);
        setDetail(resolvedDetail);
        sourceSearchLoaderRef.current = () =>
          enrichAvailableSources(resolvedDetail);
        if (alreadyFetchedDetail) {
          void enrichAvailableSources(resolvedDetail);
        }
        if (currentEpisodeIndexRef.current >= resolvedDetail.episodes.length) {
          setCurrentEpisodeIndex(0);
        }

        const syncPlayUrl = (nextDoubanId: number) => {
          const newUrl = new URL(window.location.href);
          newUrl.searchParams.set('source', resolvedDetail.source);
          newUrl.searchParams.set('id', resolvedDetail.id);
          if (resolvedYear) {
            newUrl.searchParams.set('year', resolvedYear);
          }
          newUrl.searchParams.set('title', resolvedTitle);
          // 封面不再进地址栏：由详情接口 / 播放记录兜底回填；旧的 poster 参数在此被清掉
          newUrl.searchParams.delete('poster');
          if (nextDoubanId > 0) {
            newUrl.searchParams.set('douban_id', String(nextDoubanId));
          } else {
            newUrl.searchParams.delete('douban_id');
          }
          newUrl.searchParams.delete('prefer');
          newUrl.searchParams.delete('fsource');
          newUrl.searchParams.delete('fid');
          replacePlayPageUrl(newUrl.toString());
        };

        syncPlayUrl(resolvedDoubanId);

        setLoadingStage('ready');
        setLoadingMessage('线路已就绪，即将开播');

        if (isActive()) {
          setLoading(false);
        }

        // 🚀 非阻塞后台补全详情：/api/search 已有完整可播剧集，不再为缺失 douban_id 阻塞首屏开播；
        // 后台拉取 /api/detail 后再静默回填演员阵容/短评/简介所需的元数据。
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
            if (
              (currentSourceRef && currentSourceRef.current !== targetSource) ||
              (currentIdRef && currentIdRef.current !== targetId)
            ) {
              return;
            }
            const nextDoubanId = resolveDoubanId(
              hydrated,
              videoDoubanIdRef.current || fallbackDoubanIdRef.current || null,
            );
            const nextCover = selectUsableImageUrl(
              resolvedCover,
              hydrated.poster,
            );
            const mergedDetail: SearchResult = {
              ...hydrated,
              title: resolvedTitle || hydrated.title,
              year: resolvedYear || hydrated.year,
              poster: nextCover || hydrated.poster,
              douban_id: nextDoubanId || hydrated.douban_id,
              // 保留首屏已采用的播放地址数组，避免后台补全引发播放地址引用抖动
              episodes:
                resolvedDetail.episodes.length > 0
                  ? resolvedDetail.episodes
                  : hydrated.episodes,
            };
            if (nextDoubanId > 0 && nextDoubanId !== resolvedDoubanId) {
              setVideoDoubanId(nextDoubanId);
              syncPlayUrl(nextDoubanId);
            }
            if (nextCover && nextCover !== resolvedCover) {
              setVideoCover(nextCover);
            }
            setDetail(mergedDetail);
            const currentList = availableSourcesRef?.current || sourcesInfo;
            setAvailableSources(replaceSourceDetail(currentList, mergedDetail));
          });
        }
      } catch (error) {
        if (!isActive()) return;
        console.error('初始化失败:', error);
        failInitialization(error);
      }
    };

    initAll();
    return () => {
      if (latestRequestRef.current === requestId) {
        latestRequestRef.current += 1;
        sourceSearchLoaderRef.current = null;
      }
    };
  }, [
    currentId,
    currentSource,
    fallbackId,
    fallbackSource,
    currentIdRef,
    currentEpisodeIndexRef,
    currentSourceRef,
    availableSourcesRef,
    deviceInfo,
    detailRef,
    handleError,
    optimizationEnabled,
    searchTitle,
    searchType,
    setAvailableSources,
    setCurrentEpisodeIndex,
    setCurrentId,
    setCurrentSource,
    setDetail,
    setError,
    setLoading,
    setLoadingMessage,
    setLoadingStage,
    setNeedPrefer,
    setSourceSearchError,
    setSourceSearchLoading,
    setSpeedTestProgress,
    setVideoCover,
    setVideoDoubanId,
    setVideoTitle,
    setVideoYear,
    videoDoubanIdRef,
    videoTitle,
    videoTitleRef,
    videoYearRef,
  ]);

  return { loadAvailableSources };
}
