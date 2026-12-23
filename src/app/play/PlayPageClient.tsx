'use client';

import { useSearchParams } from 'next/navigation';
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { danmakuMediaKey } from '@/lib/danmaku';
import { computeVariantOrdinal } from '@/lib/danmu/episode-match';
import { ensureVideoSource } from '@/lib/hls-playback';
import { isInternalPlayUrlSync } from '@/lib/play-navigation';
import type { SearchResult } from '@/lib/types';
import { selectUsableImageUrl } from '@/lib/utils';
import { useAiRecommendStatus } from '@/hooks/useAiRecommendStatus';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';
import { usePlayPageAnalytics } from '@/hooks/usePlayPageAnalytics';
import { useSyncedRef } from '@/hooks/useSyncedRef';

import { PlayBackToTop } from '@/components/play/BackToTopButton';
import ErrorScreen from '@/components/play/ErrorScreen';
import LoadingScreen from '@/components/play/LoadingScreen';
import PlayerAndEpisodeSection from '@/components/play/PlayerAndEpisodeSection';

import { useBangumiDetails } from './hooks/useBangumiDetails';
import { useDanmuController } from './hooks/useDanmuController';
import { useEpisodeControls } from './hooks/useEpisodeControls';
import { useEpisodeDanmuSync } from './hooks/useEpisodeDanmuSync';
import { useEpisodeSubtitles } from './hooks/useEpisodeSubtitles';
import { useErrorHandler } from './hooks/useErrorHandler';
import { useFavorite } from './hooks/useFavorite';
import { MemoryPressure, useMemoryMonitor } from './hooks/useMemoryMonitor';
import { useNetdiskSearch } from './hooks/useNetdiskSearch';
import { useThrottle } from './hooks/usePerformance';
import { usePlayerInitializer } from './hooks/usePlayerInitializer';
import { usePlayerLifecycle } from './hooks/usePlayerLifecycle';
import { usePlayProgress } from './hooks/usePlayProgress';
import { usePlayRecordSync } from './hooks/usePlayRecordSync';
import {
  usePlayDocumentTitle,
  usePlayRouteAndState,
} from './hooks/usePlayRouteAndState';
import { usePlaySessionCoordinator } from './hooks/usePlaySessionCoordinator';
import { usePlaySingleRecord } from './hooks/usePlaySingleRecord';
import { useSourceInitialization } from './hooks/useSourceInitialization';
import { useSourceSwitcher } from './hooks/useSourceSwitcher';
import { detectDevice } from './utils/deviceDetection';
import { isNearVideoEnd } from './utils/playerTimings';

function PlayPageClient() {
  const searchParams = useSearchParams();
  const [resolvedRecordTarget, setResolvedRecordTarget] = useState<{
    source: string;
    id: string;
  } | null>(null);
  const recordSource =
    resolvedRecordTarget?.source || searchParams.get('source') || '';
  const recordId = resolvedRecordTarget?.id || searchParams.get('id') || '';
  const playRecords = usePlaySingleRecord(recordSource, recordId);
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
    isSkipSettingOpen,
    setIsSkipSettingOpen,
    hasOpenedInfoOverlay,
    markInfoOverlayOpened,
    setExternalDanmuEnabled,
    blockAdEnabled,
    setBlockAdEnabled,
    optimizationEnabled,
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

  if (
    currentSource &&
    currentId &&
    (resolvedRecordTarget?.source !== currentSource ||
      resolvedRecordTarget?.id !== currentId)
  ) {
    setResolvedRecordTarget({ source: currentSource, id: currentId });
  }
  const { currentEpisode: currentEpisodeIndex, duration: videoDuration } =
    state.playback;
  const {
    detail,
    availableSources,
    isVideoLoading,
    videoLoadingStage,
    sourceSearchLoading,
    sourceSearchError,
  } = state.media;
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
  const analytics = usePlayPageAnalytics({
    videoId: currentId,
    videoTitle,
    videoType: (detail?.episodes?.length || 0) > 1 ? 'tv' : 'movie',
    source: currentSource,
    duration: videoDuration,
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
  const variantEpisode = computeVariantOrdinal(
    detail?.episodes_titles || [],
    currentEpisodeIndex,
  );
  const variantEpisodeRef = useSyncedRef(variantEpisode);

  const totalEpisodes = useMemo(
    () => detail?.episodes?.length || 0,
    [detail?.episodes],
  );
  const isMovieRef = useSyncedRef(totalEpisodes === 1);

  const { episodeSubtitle } = useEpisodeSubtitles({
    videoTitle: detail?.title || videoTitle,
    videoYear,
    currentEpisodeIndex,
    totalEpisodes,
    localEpisodeTitle: episodeTitle,
    variantEpisode,
    enabled: !loading && totalEpisodes > 1,
  });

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

  const {
    refs: session,
    transitions,
    finishRecordRestore,
    resetPlayRecordSync,
  } = usePlaySessionCoordinator();
  const beforeUnmountProgressSaveRef = useRef<(() => void) | null>(null);

  const updateVideoUrl = useCallback(
    (detailData: SearchResult | null, episodeIndex: number) => {
      const nextUrl =
        detailData?.episodes &&
        episodeIndex >= 0 &&
        episodeIndex < detailData.episodes.length
          ? detailData.episodes[episodeIndex] || ''
          : '';
      if (nextUrl !== videoUrlRef.current) {
        actions.setVideoUrl(nextUrl);
      }
    },
    [actions, videoUrlRef],
  );

  const deviceInfo = useMemo(() => detectDevice(), []);

  const handleRouteChangeReset = useCallback(() => {
    actions.setMovieDetails(null);
    actions.setBangumiDetails(null);
    actions.setLoadingMovie(false);
    actions.setLoadingBangumi(false);
    finishRecordRestore();
    resetPlayRecordSync();
    setVideoTitle(routeParams.title);
    setVideoYear(routeParams.year);
    setVideoCover(routeParams.poster);
    setVideoDoubanId(routeParams.doubanId);
  }, [
    actions,
    finishRecordRestore,
    resetPlayRecordSync,
    routeParams.doubanId,
    routeParams.poster,
    routeParams.title,
    routeParams.year,
    setVideoCover,
    setVideoDoubanId,
    setVideoTitle,
    setVideoYear,
  ]);

  const { loadAvailableSources } = useSourceInitialization({
    currentSource: routeParams.source,
    currentId: routeParams.id,
    fallbackSource: routeParams.fallbackSource,
    fallbackId: routeParams.fallbackId,
    videoTitle: routeParams.title,
    searchTitle: routeParams.searchTitle,
    routeYear: routeParams.year,
    routeDoubanId: routeParams.doubanId || null,
    onRouteChangeReset: handleRouteChangeReset,
    fallbackTitle: routePlayRecord?.title,
    fallbackCover: selectUsableImageUrl(
      routeParams.poster,
      routePlayRecord?.cover,
    ),
    fallbackDoubanId: routePlayRecord?.douban_id,
    searchType: routeParams.searchType,
    optimizationEnabled,
    deviceInfo,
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
    setDetail: actions.setDetail,
    setAvailableSources: actions.setAvailableSources,
    setCurrentEpisodeIndex: actions.setEpisode,
    currentEpisodeIndexRef,
    setLoading: actions.setLoading,
    setError: actions.setError,
    setLoadingStage: actions.setLoadingStage,
    setLoadingMessage: actions.setLoadingMessage,
    setSourceSearchLoading: actions.setSourceSearchLoading,
    setSourceSearchError: actions.setSourceSearchError,
    setSpeedTestProgress: actions.setSpeedTestProgress,
    errorHandler,
  });

  const {
    handleDanmuOperationOptimized,
    loadExternalDanmu,
    resetDanmuLoadState,
    resetDanmakuSettings,
  } = useDanmuController({
    isMobile: deviceInfo.isMobile,
    artPlayerRef: session.artPlayerRef,
    danmuOperationTimer: transitions.danmuOperationTimer,
    externalDanmuEnabledRef,
    setExternalDanmuEnabled,
    videoTitleRef,
    videoYearRef,
    videoDoubanIdRef,
    videoUrlRef,
    episodeTitleRef,
    variantEpisodeRef,
    isMovieRef,
    danmuLoadingRef: session.danmuLoadingRef,
    lastDanmuLoadKeyRef: session.lastDanmuLoadKeyRef,
    currentSourceRef,
    currentEpisodeIndexRef,
    canUseSharedCacheRef: isLoggedInRef,
  });
  const loadExternalDanmuRef = useSyncedRef<typeof loadExternalDanmu | null>(
    loadExternalDanmu,
  );

  const { requestWakeLock, releaseWakeLock, cleanupPlayer } =
    usePlayerLifecycle({
      artPlayerRef: session.artPlayerRef,
      danmuPluginStateRef: session.danmuPluginStateRef,
      videoErrorHandlerRef: session.videoErrorHandlerRef,
      transitions,
      switchPromiseRef: session.switchPromiseRef,
      isSourceChangingRef: session.isSourceChangingRef,
      isVideoLoading,
      setIsVideoLoading: actions.setIsVideoLoading,
      resetDanmuLoadState,
      onBeforeUnmountRef: beforeUnmountProgressSaveRef,
    });

  useEpisodeDanmuSync({
    detail,
    currentEpisodeIndex,
    updateVideoUrl,
    transitions,
    lastDanmuLoadKeyRef: session.lastDanmuLoadKeyRef,
    danmuLoadingRef: session.danmuLoadingRef,
    artPlayerRef: session.artPlayerRef,
    danmuPluginStateRef: session.danmuPluginStateRef,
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
    isEpisodeChangingRef: session.isEpisodeChangingRef,
    setCurrentEpisodeIndex: actions.setEpisode,
    playRecordKeyRef: session.playRecordKeyRef,
    playRecordAppliedRef: session.playRecordAppliedRef,
    artPlayerRef: session.artPlayerRef,
    transitions,
  });

  const { handleSourceChange, switchingSourceKey } = useSourceSwitcher({
    setVideoLoadingStage: actions.setVideoLoadingStage,
    setIsVideoLoading: actions.setIsVideoLoading,
    lastDanmuLoadKeyRef: session.lastDanmuLoadKeyRef,
    danmuLoadingRef: session.danmuLoadingRef,
    artPlayerRef: session.artPlayerRef,
    currentSourceRef,
    currentIdRef,
    availableSources,
    currentEpisodeIndex,
    setVideoTitle,
    setVideoYear,
    setVideoCover,
    setVideoDoubanId,
    videoDoubanIdRef,
    setCurrentSource,
    setCurrentId,
    setDetail: actions.setDetail,
    setAvailableSources: actions.setAvailableSources,
    setCurrentEpisodeIndex: actions.setEpisode,
    transitions,
    externalDanmuEnabledRef,
    loadExternalDanmu,
    resetDanmuLoadState,
  });

  const { saveCurrentPlayProgress } = usePlayProgress({
    artPlayerRef: session.artPlayerRef,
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
    lastSaveTimeRef: session.lastSaveTimeRef,
    releaseWakeLock,
    cleanupPlayer,
    requestWakeLock,
  });
  useEffect(() => {
    beforeUnmountProgressSaveRef.current = () => {
      // cacheComponents (<Activity mode="hidden">) 离开 /play 时只清理 effect 而不重置 refs：
      // 在 cleanupPlayer() 销毁播放器前把实时进度写入 resumeTimeRef，确保返回 /play 时无缝续播。
      const player = session.artPlayerRef.current;
      const currentTime = player?.currentTime ?? 0;
      const duration = player?.duration ?? 0;
      if (
        Number.isFinite(currentTime) &&
        currentTime > 1 &&
        !isNearVideoEnd(currentTime, duration)
      ) {
        session.resumeTimeRef.current = currentTime;
      }
      void saveCurrentPlayProgress({ reason: 'unmount' });
    };
  }, [saveCurrentPlayProgress, session.artPlayerRef, session.resumeTimeRef]);

  const { handleEpisodeChange, handleNextEpisode } = useEpisodeControls({
    totalEpisodes,
    artPlayerRef: session.artPlayerRef,
    saveCurrentPlayProgress,
    setCurrentEpisodeIndex: actions.setEpisode,
    detailRef,
    currentEpisodeIndexRef,
    transitions,
  });

  const { playerInstanceId } = usePlayerInitializer({
    videoUrl,
    loading,
    currentEpisodeIndex,
    artRef: session.artRef,
    detail,
    totalEpisodes,
    setError: actions.setError,
    userAgent: deviceInfo.userAgent,
    isIOSGlobal: deviceInfo.isIOS,
    isIOS13Global: deviceInfo.isIOS13,
    isMobileGlobal: deviceInfo.isMobile,
    artPlayerRef: session.artPlayerRef,
    blockAdEnabled,
    blockAdEnabledRef,
    setBlockAdEnabled,
    setCurrentEpisodeIndex: actions.setEpisode,
    handleDanmuOperationOptimized,
    handleNextEpisode,
    handleSourceChange,
    loadAvailableSources,
    currentSource,
    currentId,
    setAvailableSources: actions.setAvailableSources,
    availableSourcesRef,
    setIsVideoLoading: actions.setIsVideoLoading,
    setLoading: actions.setLoading,
    videoTitle,
    videoCover,
    detailRef,
    currentEpisodeIndexRef,
    resumeTimeRef: session.resumeTimeRef,
    memoryPressure,
    externalDanmuEnabledRef,
    throttledTimeUpdate,
    saveCurrentPlayProgress,
    lastSaveTimeRef: session.lastSaveTimeRef,
    lastVolumeRef: session.lastVolumeRef,
    lastPlaybackRateRef: session.lastPlaybackRateRef,
    requestWakeLock,
    releaseWakeLock,
    analytics,
    ensureVideoSource,
    loadExternalDanmuRef,
    switchPromiseRef: session.switchPromiseRef,
    danmuPluginStateRef: session.danmuPluginStateRef,
    isSourceChangingRef: session.isSourceChangingRef,
    sourceChangeOwnerRef: session.sourceChangeOwnerRef,
    isEpisodeChangingRef: session.isEpisodeChangingRef,
    isSkipControllerTriggeredRef: session.isSkipControllerTriggeredRef,
    videoEndedHandledRef: session.videoEndedHandledRef,
    isRestoringFromRecordRef: session.isRestoringFromRecordRef,
    videoErrorHandlerRef: session.videoErrorHandlerRef,
    cleanupPlayer,
  });

  // 稳定子组件 props 引用：避免 duration 每秒更新时弹幕面板/AI 助手整棵子树无谓重渲染
  // 注意：必须位于下方 loading/error 提前返回之前，保持 Hook 调用顺序稳定
  const danmakuProps = useMemo(
    () => ({
      mediaKey: danmakuMediaKey(videoTitle, videoYear, videoDoubanId),
      title: videoTitle,
      episodeIndex: currentEpisodeIndex,
      enabled: externalDanmuEnabled,
      onToggle: handleDanmuOperationOptimized,
      onResetDisplaySettings: resetDanmakuSettings,
      canUseSharedCache: isLoggedIn,
    }),
    [
      videoTitle,
      videoYear,
      videoDoubanId,
      currentEpisodeIndex,
      externalDanmuEnabled,
      handleDanmuOperationOptimized,
      resetDanmakuSettings,
      isLoggedIn,
    ],
  );

  const aiAssistantProps = useMemo(
    () => ({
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
        artPlayerRef: session.artPlayerRef,
      },
    }),
    [
      isLoggedIn,
      aiAssistantEnabled,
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
      session.artPlayerRef,
    ],
  );

  if (loading) {
    return (
      <LoadingScreen
        loadingStage={loadingStage}
        loadingMessage={loadingMessage}
        speedTestProgress={speedTestProgress}
        videoTitle={videoTitle || routeParams.searchTitle}
        videoYear={videoYear}
      />
    );
  }

  if (error) {
    return <ErrorScreen error={error} />;
  }

  return (
    <>
      <div className='px-0 md:h-full'>
        <div className='mx-auto flex max-w-full flex-col md:h-full'>
          <PlayerAndEpisodeSection
            playerRef={session.artRef}
            onOpenInfoOverlay={markInfoOverlayOpened}
            playerProps={{
              isVideoLoading,
              videoLoadingStage,
              playerInstanceId,
              currentSource,
              currentId,
              detailTitle: detail?.title,
              episodeName: episodeSubtitle,
              episodeIndex: currentEpisodeIndex,
              totalEpisodes,
              artPlayerRef: session.artPlayerRef,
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
            danmakuProps={danmakuProps}
            aiAssistantProps={aiAssistantProps}
          />
        </div>
      </div>

      <PlayBackToTop />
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
  const [routeSession, setRouteSession] = useState({
    lastRouteQuery: routeQuery,
    sessionKey: 0,
  });
  if (routeSession.lastRouteQuery !== routeQuery) {
    setRouteSession({
      lastRouteQuery: routeQuery,
      sessionKey: isInternalPlayUrlSync(routeQuery)
        ? routeSession.sessionKey
        : routeSession.sessionKey + 1,
    });
  }

  return <PlayPageClient key={routeSession.sessionKey} />;
}
