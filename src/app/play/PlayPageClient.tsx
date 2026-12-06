'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useMemo, useRef, useState } from 'react';

import { danmakuMediaKey } from '@/lib/danmaku';
import { computeVariantOrdinal } from '@/lib/danmu/episode-match';
import { generateStorageKey } from '@/lib/db.client';
import { ensureVideoSource } from '@/lib/hls-playback';
import { isInternalPlayUrlSync } from '@/lib/play-navigation';
import type { SearchResult } from '@/lib/types';
import { selectUsableImageUrl } from '@/lib/utils';
import { useAiRecommendStatus } from '@/hooks/useAiRecommendStatus';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';
import { usePlayPageAnalytics } from '@/hooks/usePlayPageAnalytics';
import { useSyncedRef } from '@/hooks/useSyncedRef';

import BackToTopButton from '@/components/play/BackToTopButton';
import ErrorScreen from '@/components/play/ErrorScreen';
import LoadingScreen from '@/components/play/LoadingScreen';
import PlayerAndEpisodeSection from '@/components/play/PlayerAndEpisodeSection';

import {
  PlaybackDataProvider,
  usePlaybackData,
} from '@/contexts/PlayPageContext';

import { useBangumiDetails } from './hooks/useBangumiDetails';
import { useDanmuController } from './hooks/useDanmuController';
import { useEpisodeControls } from './hooks/useEpisodeControls';
import { useEpisodeDanmuSync } from './hooks/useEpisodeDanmuSync';
import { useErrorHandler } from './hooks/useErrorHandler';
import { useFavorite } from './hooks/useFavorite';
import { MemoryPressure, useMemoryMonitor } from './hooks/useMemoryMonitor';
import { useNetdiskSearch } from './hooks/useNetdiskSearch';
import { useThrottle } from './hooks/usePerformance';
import {
  type PlayArtplayer,
  usePlayerInitializer,
} from './hooks/usePlayerInitializer';
import {
  type DanmakuPluginStateSnapshot,
  usePlayerLifecycle,
} from './hooks/usePlayerLifecycle';
import { usePlayProgress } from './hooks/usePlayProgress';
import { usePlayRecordSync } from './hooks/usePlayRecordSync';
import {
  usePlayDocumentTitle,
  usePlayRouteAndState,
} from './hooks/usePlayRouteAndState';
import { useSourceInitialization } from './hooks/useSourceInitialization';
import {
  type SourceChangeOwner,
  useSourceSwitcher,
} from './hooks/useSourceSwitcher';
import type { DanmakuItemLike } from './utils/danmakuRuntime';
import { detectDevice } from './utils/deviceDetection';
import type { PlayerMediaSwitchResult } from './utils/playerSwitch';

function PlayPageClient() {
  const { playRecords } = usePlaybackData();
  const isLoggedIn = useIsLoggedIn();
  const isLoggedInRef = useSyncedRef(isLoggedIn);
  const aiAssistantEnabled = useAiRecommendStatus({
    immediate: true,
    enabled: isLoggedIn,
  });

  const { pressure: memoryPressure }: { pressure: MemoryPressure } =
    useMemoryMonitor({
      checkInterval: 30000,
      enableAutoCleanup: true,
    });

  const {
    routeParams,
    routePlayRecord,
    state,
    actions,
    setVideoTitle,
    setVideoYear,
    setVideoCover,
    setVideoDoubanId,
    setCurrentSource,
    setCurrentId,
    setVideoDuration,
    showBackToTop,
    isSkipSettingOpen,
    setIsSkipSettingOpen,
    scrollToTop,
    setExternalDanmuEnabled,
    blockAdEnabled,
    setBlockAdEnabled,
    optimizationEnabled,
    needPreferRef,
    setNeedPrefer,
  } = usePlayRouteAndState(playRecords);

  const { loading, error, loadingStage, loadingMessage, speedTestProgress } =
    state.player;
  const {
    title: videoTitle,
    year: videoYear,
    cover: videoCover,
    doubanId: videoDoubanId,
    source: currentSource,
    id: currentId,
    url: videoUrl,
  } = state.video;
  const { currentEpisode: currentEpisodeIndex, duration: videoDuration } =
    state.playback;
  const {
    movie: movieDetails,
    bangumi: bangumiDetails,
    loadingMovie: loadingMovieDetails,
    loadingBangumi: loadingBangumiDetails,
  } = state.details;
  const externalDanmuEnabled = state.danmaku.enabled;

  const videoDurationRef = useSyncedRef(videoDuration);
  const throttledTimeUpdate = useThrottle((duration: number) => {
    if (duration > 0 && Math.abs(duration - videoDurationRef.current) > 0.5) {
      setVideoDuration(duration);
    }
  }, 1000);

  const errorHandler = useErrorHandler();
  const [detail, setDetail] = useState<SearchResult | null>(null);
  const [availableSources, setAvailableSources] = useState<SearchResult[]>([]);
  const [isVideoLoading, setIsVideoLoading] = useState(true);
  const [videoLoadingStage, setVideoLoadingStage] = useState<
    'initing' | 'sourceChanging'
  >('initing');
  const [hasOpenedInfoOverlay, setHasOpenedInfoOverlay] = useState(false);
  const [sourceSearchLoading, setSourceSearchLoading] = useState(false);
  const [sourceSearchError, setSourceSearchError] = useState<string | null>(
    null,
  );

  const analytics = usePlayPageAnalytics({
    videoId: currentId,
    videoTitle,
    videoType: (detail?.episodes?.length || 0) > 1 ? 'tv' : 'movie',
    source: currentSource,
    duration: state.playback.duration,
  });

  const blockAdEnabledRef = useSyncedRef(blockAdEnabled);
  const externalDanmuEnabledRef = useSyncedRef(externalDanmuEnabled);
  const currentSourceRef = useSyncedRef(currentSource);
  const currentIdRef = useSyncedRef(currentId);
  const videoUrlRef = useSyncedRef(videoUrl);
  const videoTitleRef = useSyncedRef(videoTitle);
  const videoYearRef = useSyncedRef(videoYear);
  const videoDoubanIdRef = useSyncedRef(videoDoubanId);
  const detailRef = useSyncedRef(detail);
  const currentEpisodeIndexRef = useSyncedRef(currentEpisodeIndex);
  const availableSourcesRef = useSyncedRef(availableSources);

  // 本地集名与同版式序数：弹幕智能匹配（综艺按日期/版式对齐）用
  const episodeTitle =
    detail?.episodes_titles?.[currentEpisodeIndex]?.trim() || '';
  const episodeTitleRef = useSyncedRef(episodeTitle);
  const variantEpisodeRef = useSyncedRef(
    computeVariantOrdinal(detail?.episodes_titles || [], currentEpisodeIndex),
  );

  const totalEpisodes = useMemo(
    () => detail?.episodes?.length || 0,
    [detail?.episodes],
  );

  usePlayDocumentTitle({
    videoTitle,
    episodeTitle,
    currentEpisodeIndex,
    totalEpisodes,
  });

  const {
    netdiskResults,
    netdiskLoading,
    netdiskError,
    netdiskTotal,
    handleNetDiskSearch,
  } = useNetdiskSearch();

  useBangumiDetails({
    videoDoubanId,
    bangumiDetails,
    setBangumiDetails: actions.setBangumiDetails,
    setLoadingBangumiDetails: actions.setLoadingBangumi,
    movieDetails,
    setMovieDetails: actions.setMovieDetails,
    setLoadingMovieDetails: actions.setLoadingMovie,
    enabled: (!loading && !isVideoLoading) || hasOpenedInfoOverlay,
  });

  const { favorited, handleToggleFavorite } = useFavorite({
    currentSource,
    currentId,
    videoTitle,
    detail,
    searchTitle: routeParams.searchTitle,
    enabled: isLoggedIn && !loading,
  });

  const handleFavoriteWithAnalytics = useCallback(async () => {
    const outcome = await handleToggleFavorite();
    if (outcome === 'favorited') {
      analytics.trackFavorite();
    } else if (outcome === 'unfavorited') {
      analytics.trackUnfavorite();
    }
  }, [handleToggleFavorite, analytics]);

  // 跨 hook 共享的可变协调引用
  const videoUrlRequestIdRef = useRef(0);
  const resumeTimeRef = useRef<number | null>(null);
  const lastVolumeRef = useRef<number>(0.7);
  const lastPlaybackRateRef = useRef<number>(1.0);
  const isRestoringFromRecordRef = useRef(false);
  const playRecordKeyRef = useRef<string | null>(null);
  const playRecordAppliedRef = useRef(false);
  const lastSaveTimeRef = useRef<number>(0);
  const danmuLoadingRef = useRef<boolean>(false);
  const lastDanmuLoadKeyRef = useRef<string>('');
  const loadExternalDanmuRef = useRef<
    (() => Promise<DanmakuItemLike[]>) | null
  >(null);
  const danmuOperationTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const episodeSwitchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const danmuPluginStateRef = useRef<DanmakuPluginStateSnapshot | null>(null);
  const isSourceChangingRef = useRef<boolean>(false);
  const sourceChangeOwnerRef = useRef<SourceChangeOwner | null>(null);
  const isEpisodeChangingRef = useRef<boolean>(false);
  const isSkipControllerTriggeredRef = useRef<boolean>(false);
  const videoEndedHandledRef = useRef<boolean>(false);
  const switchPromiseRef = useRef<Promise<PlayerMediaSwitchResult> | null>(
    null,
  );
  const artPlayerRef = useRef<PlayArtplayer | null>(null);
  const artRef = useRef<HTMLDivElement | null>(null);
  const videoErrorHandlerRef = useRef<((e: Event) => void) | null>(null);

  const updateVideoUrl = useCallback(
    async (detailData: SearchResult | null, episodeIndex: number) => {
      const requestId = ++videoUrlRequestIdRef.current;
      const commitVideoUrl = (url: string) => {
        if (requestId !== videoUrlRequestIdRef.current) return;
        if (url !== videoUrlRef.current) {
          actions.setVideoUrl(url);
        }
      };

      if (
        !detailData ||
        !detailData.episodes ||
        episodeIndex >= detailData.episodes.length
      ) {
        commitVideoUrl('');
        return;
      }

      commitVideoUrl(detailData.episodes[episodeIndex] || '');
    },
    [actions, videoUrlRef],
  );

  const deviceInfo = useMemo(() => detectDevice(), []);

  const { loadAvailableSources } = useSourceInitialization({
    currentSource: routeParams.source,
    currentId: routeParams.id,
    fallbackSource: routeParams.fallbackSource,
    fallbackId: routeParams.fallbackId,
    videoTitle: routeParams.title,
    searchTitle: routeParams.searchTitle,
    fallbackTitle: routePlayRecord?.title,
    fallbackCover: selectUsableImageUrl(
      routeParams.poster,
      routePlayRecord?.cover,
    ),
    fallbackDoubanId: routePlayRecord?.douban_id,
    searchType: routeParams.searchType,
    needPreferRef,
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
    setCurrentEpisodeIndex: actions.setEpisode,
    currentEpisodeIndexRef,
    setLoading: actions.setLoading,
    setError: actions.setError,
    setLoadingStage: actions.setLoadingStage,
    setLoadingMessage: actions.setLoadingMessage,
    setSourceSearchLoading,
    setSourceSearchError,
    setSpeedTestProgress: actions.setSpeedTestProgress,
    errorHandler,
  });

  const {
    handleDanmuOperationOptimized,
    loadExternalDanmu,
    resetDanmuLoadState,
    resetDanmakuSettings,
  } = useDanmuController({
    artPlayerRef,
    danmuOperationTimeoutRef,
    externalDanmuEnabledRef,
    setExternalDanmuEnabled,
    videoTitleRef,
    videoYearRef,
    videoDoubanIdRef,
    videoUrlRef,
    episodeTitleRef,
    variantEpisodeRef,
    danmuLoadingRef,
    lastDanmuLoadKeyRef,
    currentSourceRef,
    currentEpisodeIndexRef,
    canUseSharedCacheRef: isLoggedInRef,
  });
  loadExternalDanmuRef.current = loadExternalDanmu;

  const { requestWakeLock, releaseWakeLock, cleanupPlayer } =
    usePlayerLifecycle({
      artPlayerRef,
      danmuOperationTimeoutRef,
      episodeSwitchTimeoutRef,
      danmuPluginStateRef,
      videoErrorHandlerRef,
      isSourceChangingRef,
      sourceChangeOwnerRef,
      switchPromiseRef,
      isVideoLoading,
      setIsVideoLoading,
      resetDanmuLoadState,
    });

  useEpisodeDanmuSync({
    detail,
    currentEpisodeIndex,
    updateVideoUrl,
    isSourceChangingRef,
    isEpisodeChangingRef,
    isSkipControllerTriggeredRef,
    videoEndedHandledRef,
    lastDanmuLoadKeyRef,
    danmuLoadingRef,
    episodeSwitchTimeoutRef,
    artPlayerRef,
    danmuPluginStateRef,
    externalDanmuEnabledRef,
    loadExternalDanmu,
    resetDanmuLoadState,
  });

  usePlayRecordSync({
    currentSource,
    currentId,
    totalEpisodes,
    playRecords,
    currentEpisodeIndexRef,
    isEpisodeChangingRef,
    isSourceChangingRef,
    setCurrentEpisodeIndex: actions.setEpisode,
    resumeTimeRef,
    playRecordKeyRef,
    playRecordAppliedRef,
    artPlayerRef,
    isRestoringFromRecordRef,
  });

  const { handleSourceChange, switchingSourceKey } = useSourceSwitcher({
    setVideoLoadingStage,
    setIsVideoLoading,
    lastDanmuLoadKeyRef,
    danmuLoadingRef,
    danmuOperationTimeoutRef,
    episodeSwitchTimeoutRef,
    artPlayerRef,
    currentSourceRef,
    currentIdRef,
    availableSources,
    currentEpisodeIndex,
    resumeTimeRef,
    setVideoTitle,
    setVideoYear,
    setVideoCover,
    setVideoDoubanId,
    videoDoubanIdRef,
    setCurrentSource,
    setCurrentId,
    setDetail,
    setAvailableSources,
    setCurrentEpisodeIndex: actions.setEpisode,
    isSourceChangingRef,
    sourceChangeOwnerRef,
    externalDanmuEnabledRef,
    loadExternalDanmu,
    resetDanmuLoadState,
  });

  const { saveCurrentPlayProgress } = usePlayProgress({
    artPlayerRef,
    currentSourceRef,
    currentIdRef,
    videoTitleRef,
    videoCover,
    videoDoubanIdRef,
    detailRef,
    playRecords,
    availableSourcesRef,
    movieDetails,
    bangumiDetails,
    currentEpisodeIndexRef,
    searchTitle: routeParams.searchTitle,
    lastSaveTimeRef,
    releaseWakeLock,
    cleanupPlayer,
    requestWakeLock,
  });

  const { handleEpisodeChange, handleNextEpisode } = useEpisodeControls({
    totalEpisodes,
    artPlayerRef,
    saveCurrentPlayProgress,
    setCurrentEpisodeIndex: actions.setEpisode,
    detailRef,
    currentEpisodeIndexRef,
    isSkipControllerTriggeredRef,
  });

  const { playerInstanceId } = usePlayerInitializer({
    videoUrl,
    loading,
    currentEpisodeIndex,
    artRef,
    detail,
    totalEpisodes,
    setError: actions.setError,
    userAgent: deviceInfo.userAgent,
    isIOSGlobal: deviceInfo.isIOS,
    isIOS13Global: deviceInfo.isIOS13,
    isMobileGlobal: deviceInfo.isMobile,
    artPlayerRef,
    blockAdEnabled,
    blockAdEnabledRef,
    setBlockAdEnabled,
    setCurrentEpisodeIndex: actions.setEpisode,
    handleDanmuOperationOptimized,
    handleNextEpisode,
    handleSourceChange,
    currentSource,
    currentId,
    setAvailableSources,
    availableSourcesRef,
    setIsVideoLoading,
    setLoading: actions.setLoading,
    videoTitle,
    videoCover,
    detailRef,
    currentEpisodeIndexRef,
    resumeTimeRef,
    memoryPressure,
    externalDanmuEnabledRef,
    throttledTimeUpdate,
    saveCurrentPlayProgress,
    lastSaveTimeRef,
    lastVolumeRef,
    lastPlaybackRateRef,
    requestWakeLock,
    releaseWakeLock,
    analytics,
    ensureVideoSource,
    loadExternalDanmuRef,
    switchPromiseRef,
    danmuPluginStateRef,
    isSourceChangingRef,
    sourceChangeOwnerRef,
    isEpisodeChangingRef,
    isSkipControllerTriggeredRef,
    videoEndedHandledRef,
    isRestoringFromRecordRef,
    videoErrorHandlerRef,
    cleanupPlayer,
  });

  return loading ? (
    <LoadingScreen
      loadingStage={loadingStage}
      loadingMessage={loadingMessage}
      speedTestProgress={speedTestProgress}
      videoTitle={videoTitle || routeParams.searchTitle}
      videoYear={videoYear}
    />
  ) : error ? (
    <ErrorScreen error={error} />
  ) : (
    <>
      <div className='px-0 md:h-full'>
        <div className='mx-auto flex max-w-full flex-col md:h-full'>
          <PlayerAndEpisodeSection
            playerRef={artRef}
            onOpenInfoOverlay={() => setHasOpenedInfoOverlay(true)}
            playerProps={{
              isVideoLoading,
              videoLoadingStage,
              playerInstanceId,
              currentSource,
              currentId,
              detailTitle: detail?.title,
              episodeName: detail?.episodes_titles?.[currentEpisodeIndex],
              episodeIndex: currentEpisodeIndex,
              artPlayerRef,
              duration: videoDuration,
              isSkipSettingOpen,
              onSkipSettingChange: setIsSkipSettingOpen,
              onNextEpisode:
                currentEpisodeIndex < totalEpisodes - 1
                  ? handleNextEpisode
                  : undefined,
              canConfigureSkip: isLoggedIn,
            }}
            episodePanelProps={{
              detail,
              currentEpisodeIndex,
              totalEpisodes,
              onEpisodeChange: handleEpisodeChange,
              onSourceChange: handleSourceChange,
              currentSource,
              currentId,
              videoTitle: routeParams.searchTitle || videoTitle,
              availableSources,
              onLoadSources: loadAvailableSources,
              sourceSearchLoading,
              sourceSearchError,
              switchingSourceKey,
              isSourceSwitching:
                isVideoLoading && videoLoadingStage === 'sourceChanging',
              disableSourceSwitch: false,
            }}
            infoProps={{
              detail,
              videoTitle,
              videoYear,
              bangumiDetails,
              movieDetails,
              loadingBangumiDetails,
              loadingMovieDetails,
              favorited,
              onToggleFavorite: handleFavoriteWithAnalytics,
              netdiskResults,
              netdiskLoading,
              netdiskError,
              netdiskTotal,
              onNetDiskSearch: handleNetDiskSearch,
              videoDoubanId: videoDoubanId || 0,
            }}
            danmakuProps={{
              mediaKey: danmakuMediaKey(videoTitle, videoYear, videoDoubanId),
              title: videoTitle,
              episodeIndex: currentEpisodeIndex,
              enabled: externalDanmuEnabled,
              onToggle: handleDanmuOperationOptimized,
              onResetDisplaySettings: resetDanmakuSettings,
              canUseSharedCache: isLoggedIn,
            }}
            aiAssistantProps={{
              enabled: isLoggedIn && aiAssistantEnabled,
              contextSource: {
                videoTitle,
                videoYear,
                videoDoubanId,
                currentSource,
                currentId,
                currentEpisodeIndex,
                totalEpisodes,
                videoDuration,
                detail,
                movieDetails,
                bangumiDetails,
                availableSources,
                favorited,
                playRecords,
                artPlayerRef,
              },
            }}
          />
        </div>
      </div>

      <BackToTopButton show={showBackToTop} onClick={scrollToTop} />
    </>
  );
}

export default function PlayPage() {
  return (
    <Suspense
      fallback={
        <LoadingScreen loadingStage='entering' loadingMessage='正在进入影院' />
      }
    >
      <PlayPageDataBoundary />
    </Suspense>
  );
}

function PlayPageDataBoundary() {
  const searchParams = useSearchParams();
  const routeQuery = searchParams.toString();
  const lastRouteQueryRef = useRef(routeQuery);
  const sessionKeyRef = useRef(0);
  if (lastRouteQueryRef.current !== routeQuery) {
    lastRouteQueryRef.current = routeQuery;
    if (!isInternalPlayUrlSync(routeQuery)) {
      sessionKeyRef.current += 1;
    }
  }

  const includePlayRecordKeys = useMemo(() => {
    const params = new URLSearchParams(routeQuery);
    const source = params.get('source');
    const id = params.get('id');

    return source && id ? [generateStorageKey(source, id)] : [];
  }, [routeQuery]);

  return (
    <PlaybackDataProvider includePlayRecordKeys={includePlayRecordKeys} eager>
      <PlayPageClient key={sessionKeyRef.current} />
    </PlaybackDataProvider>
  );
}
