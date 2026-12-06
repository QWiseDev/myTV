'use client';

import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { useEffect, useRef, useState } from 'react';

import { getHlsPlaybackMode } from '@/lib/hls-playback';
import { SearchResult } from '@/lib/types';

import { useCustomAdFilterCode } from './useCustomAdFilterCode';
import type { MemoryPressure } from './useMemoryMonitor';
import type { SourceChangeOwner } from './useSourceSwitcher';
import {
  createArtplayerConfig,
  setupArtplayerGlobals,
} from '../utils/artplayerConfig';
import type { ArtplayerRuntimeModules } from '../utils/artplayerLoader';
import { loadArtplayerModules } from '../utils/artplayerLoader';
import { getOptimizedDanmakuConfig } from '../utils/danmakuConfig';
import type { DanmakuItemLike } from '../utils/danmakuRuntime';
import type { DynamicBufferController } from '../utils/dynamicBuffer';
import { isLikelyHlsUrl } from '../utils/episodeSourceCheck';
import type { FragmentPrefetcher } from '../utils/fragmentPrefetcher';
import type { PlaybackQualityMonitor } from '../utils/playbackQualityMonitor';
import { detectPlayerBrowserSupport } from '../utils/playerBrowserSupport';
import { loadHlsModule } from '../utils/playerCdnLoader';
import { bindPlayerEvents } from '../utils/playerEventBindings';
import {
  createAdaptiveHlsRuntime,
  createChromecastPluginConfig,
  type HlsConfigRuntime,
  type HlsConstructor,
  installPlayerRuntimeControllers,
} from '../utils/playerRuntimeSetup';
import {
  createSourceFailureCoordinator,
  tryReuseExistingPlayer,
} from '../utils/playerSessionLifecycle';
import {
  buildDisplayTitle,
  type PlayerMediaSwitchResult,
} from '../utils/playerSwitch';
import type { PlayArtplayer } from '../utils/playerTypes';

export type { PlayArtplayer } from '../utils/playerTypes';

/** 片尾最后这段时间内不保存进度，避免记录停在片尾字幕处 */
const NEAR_END_SKIP_SAVE_SECONDS = 180;
/** 只有足够长的视频才启用片尾跳过；短剧等短视频整片都不足阈值，必须照常保存 */
const NEAR_END_MIN_DURATION_SECONDS = NEAR_END_SKIP_SAVE_SECONDS * 2;

export function isNearVideoEnd(currentTime: number, duration: number): boolean {
  return (
    duration >= NEAR_END_MIN_DURATION_SECONDS &&
    duration - currentTime < NEAR_END_SKIP_SAVE_SECONDS
  );
}

type AnalyticsHandlers = {
  handlePlay: (position?: number, quality?: string) => void;
  handlePause: (
    position?: number,
    reason?: 'user' | 'buffering' | 'error',
  ) => void;
  trackProgress: (value: number) => void;
  handleVolumeChange: (volume: number) => void;
  handleSpeedChange: (speed: number) => void;
  handleBufferStart: () => void;
  handleBufferEnd: (duration: number) => void;
  handleSeek: (fromPosition: number, toPosition: number) => void;
  handleFullscreenToggle: (isFullscreen: boolean) => void;
  handleQualityChange: (fromQuality: string, toQuality: string) => void;
  handlePlayerError: (
    errorType: string,
    errorMessage: string,
    context?: Record<string, unknown>,
  ) => void;
};

type DanmakuPluginSnapshot = {
  isHide?: boolean;
  isStop?: boolean;
  option?: unknown;
};

export interface UsePlayerInitializerParams {
  videoUrl: string;
  loading: boolean;
  currentEpisodeIndex: number | null;
  artRef: MutableRefObject<HTMLDivElement | null>;
  detail: SearchResult | null;
  totalEpisodes: number;
  setError: (message: string | null) => void;
  userAgent: string;
  isIOSGlobal: boolean;
  isIOS13Global: boolean;
  isMobileGlobal: boolean;
  artPlayerRef: MutableRefObject<PlayArtplayer | null>;
  blockAdEnabled: boolean;
  blockAdEnabledRef: MutableRefObject<boolean>;
  setBlockAdEnabled: (value: boolean) => void;
  setCurrentEpisodeIndex: (index: number) => void;
  handleDanmuOperationOptimized: (enabled: boolean) => void;
  handleNextEpisode: () => void;
  handleSourceChange: (
    source: string,
    id: string,
    title: string,
    options?: { initiatedBy?: 'user' | 'auto' },
  ) => Promise<void> | void;
  currentSource: string;
  currentId: string;
  setAvailableSources: Dispatch<SetStateAction<SearchResult[]>>;
  availableSourcesRef: MutableRefObject<SearchResult[]>;
  setIsVideoLoading: (value: boolean) => void;
  setLoading: (value: boolean) => void;
  videoTitle: string;
  videoCover: string;
  detailRef: MutableRefObject<SearchResult | null>;
  currentEpisodeIndexRef: MutableRefObject<number>;
  resumeTimeRef: MutableRefObject<number | null>;
  memoryPressure: MemoryPressure;
  externalDanmuEnabledRef: MutableRefObject<boolean>;
  throttledTimeUpdate: (duration: number) => void;
  saveCurrentPlayProgress: () => Promise<void> | void;
  lastSaveTimeRef: MutableRefObject<number>;
  lastVolumeRef: MutableRefObject<number>;
  lastPlaybackRateRef: MutableRefObject<number>;
  requestWakeLock: () => Promise<void> | void;
  releaseWakeLock: () => Promise<void> | void;
  analytics: AnalyticsHandlers;
  ensureVideoSource: (video: HTMLVideoElement | null, url: string) => void;
  loadExternalDanmuRef: MutableRefObject<
    (() => Promise<DanmakuItemLike[]>) | null
  >;
  switchPromiseRef: MutableRefObject<Promise<PlayerMediaSwitchResult> | null>;
  danmuPluginStateRef: MutableRefObject<DanmakuPluginSnapshot | null>;
  isSourceChangingRef: MutableRefObject<boolean>;
  sourceChangeOwnerRef: MutableRefObject<SourceChangeOwner | null>;
  isEpisodeChangingRef: MutableRefObject<boolean>;
  isSkipControllerTriggeredRef: MutableRefObject<boolean>;
  videoEndedHandledRef: MutableRefObject<boolean>;
  isRestoringFromRecordRef: MutableRefObject<boolean>;
  videoErrorHandlerRef: MutableRefObject<((e: Event) => void) | null>;
  cleanupPlayer: () => void;
  danmuEpisodeNum?: number;
  onDanmuEpisodeChange?: (offset: number) => void;
}

export function usePlayerInitializer(params: UsePlayerInitializerParams) {
  const [playerInstanceId, setPlayerInstanceId] = useState(0);
  const latestParamsRef = useRef(params);
  latestParamsRef.current = params;
  const customAdFilterCodeRef = useCustomAdFilterCode();
  const initializationGenerationRef = useRef(0);
  const mediaSessionRef = useRef(0);
  // 每个媒体只走一次自动播放兜底：避免暂停状态拖进度条被 canplay 自动恢复播放
  const autoPlayFallbackDoneRef = useRef(false);
  // 同一次媒体加载的故障只处理一次，避免连环事件重启自动换源
  const sourceFailureHandledRef = useRef(false);
  const mediaLoadingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const bufferStartAtRef = useRef<number>(0);
  const lastPlayTimeRef = useRef<number>(0);
  const dynamicBufferRef = useRef<DynamicBufferController | null>(null);
  const fragmentPrefetcherRef = useRef<FragmentPrefetcher | null>(null);
  const playbackQualityMonitorRef = useRef<PlaybackQualityMonitor | null>(null);
  const superResolutionEnabledRef = useRef<boolean>(false);
  const nextEpisodePrefetchControllerRef = useRef<AbortController | null>(null);
  const prefetchedEpisodeUrlRef = useRef<string>('');

  const {
    videoUrl,
    loading,
    currentEpisodeIndex,
    currentSource: mediaSource,
    currentId: mediaId,
    artRef,
    memoryPressure: activeMemoryPressure,
  } = params;

  useEffect(() => {
    dynamicBufferRef.current?.setMemoryPressure(activeMemoryPressure);
  }, [activeMemoryPressure]);

  useEffect(() => {
    return () => {
      nextEpisodePrefetchControllerRef.current?.abort();
      nextEpisodePrefetchControllerRef.current = null;
      dynamicBufferRef.current?.dispose();
      dynamicBufferRef.current = null;
      fragmentPrefetcherRef.current?.dispose();
      fragmentPrefetcherRef.current = null;
      playbackQualityMonitorRef.current?.dispose();
      playbackQualityMonitorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const generation = ++initializationGenerationRef.current;
    const mediaSession = ++mediaSessionRef.current;
    autoPlayFallbackDoneRef.current = false;
    sourceFailureHandledRef.current = false;
    prefetchedEpisodeUrlRef.current = '';
    nextEpisodePrefetchControllerRef.current?.abort();
    nextEpisodePrefetchControllerRef.current = null;
    const isCurrentInitialization = () =>
      initializationGenerationRef.current === generation;

    const coordinator = createSourceFailureCoordinator({
      mediaSession,
      mediaSessionRef,
      sourceFailureHandledRef,
      mediaLoadingTimeoutRef,
      dynamicBufferRef,
      latestParamsRef,
    });

    const initPlayer = async (
      { Artplayer, artplayerPluginDanmuku }: ArtplayerRuntimeModules,
      hlsRuntime: HlsConfigRuntime,
      Hls: HlsConstructor,
    ) => {
      const snapshot = latestParamsRef.current;
      if (
        !isCurrentInitialization() ||
        !Hls ||
        !videoUrl ||
        loading ||
        currentEpisodeIndex === null ||
        !artRef.current
      ) {
        return;
      }

      if (
        !snapshot.detail ||
        !snapshot.detail.episodes ||
        currentEpisodeIndex >= snapshot.detail.episodes.length ||
        currentEpisodeIndex < 0
      ) {
        snapshot.setError(`选集索引无效，当前共 ${snapshot.totalEpisodes} 集`);
        return;
      }

      const browser = detectPlayerBrowserSupport({
        userAgent: snapshot.userAgent,
        isIOS: snapshot.isIOSGlobal,
        isIOS13: snapshot.isIOS13Global,
        isMobile: snapshot.isMobileGlobal,
      });

      const existingArt = snapshot.artPlayerRef.current;
      const hlsMode = getHlsPlaybackMode(Hls, existingArt?.video);
      const isHlsUrl = isLikelyHlsUrl(videoUrl);
      const supportsHlsJs = hlsMode === 'hls.js';
      if (isHlsUrl && hlsMode === 'unsupported') {
        if (existingArt) snapshot.cleanupPlayer();
        coordinator.clearMediaLoadingTimeout();
        coordinator.finishSourceSwitch('浏览器不支持 HLS');
        snapshot.isEpisodeChangingRef.current = false;
        snapshot.setLoading(false);
        snapshot.setIsVideoLoading(false);
        snapshot.setError('当前浏览器不支持 HLS 播放，请更换浏览器后重试');
        return;
      }

      if (existingArt && !loading) {
        const outcome = await tryReuseExistingPlayer({
          existingArt,
          videoUrl,
          currentEpisodeIndex,
          isHlsUrl,
          supportsHlsJs,
          isCurrentInitialization,
          coordinator,
          activeParams: snapshot,
        });
        if (outcome === 'handled') return;
      }

      if (!isCurrentInitialization()) return;
      if (snapshot.artPlayerRef.current) {
        snapshot.cleanupPlayer();
      }
      if (!isCurrentInitialization()) return;
      if (artRef.current) {
        artRef.current.innerHTML = '';
      }

      try {
        setupArtplayerGlobals(Artplayer);

        const deviceInfo = {
          isMobile: browser.isMobile,
          isIOS: browser.isIOS,
          isIOS13: browser.isIOS13,
        };
        const { customType, fragmentPrefetcher } = createAdaptiveHlsRuntime({
          Hls,
          hlsRuntime,
          deviceInfo,
          currentSource: snapshot.currentSource,
          blockAdEnabledRef: snapshot.blockAdEnabledRef,
          customAdFilterCodeRef,
          mediaSessionRef,
          dynamicBufferRef,
          fragmentPrefetcherRef,
          latestParamsRef,
          coordinator,
        });

        const playerConfig = createArtplayerConfig({
          container: artRef.current,
          url: videoUrl,
          poster: snapshot.videoCover,
          isIOS: browser.isIOS,
          isSafari: browser.isSafari,
          isChrome: browser.isChrome,
          isMobile: browser.isMobile,
          blockAdEnabled: snapshot.blockAdEnabled,
          blockAdEnabledRef: snapshot.blockAdEnabledRef,
          externalDanmuEnabledRef: snapshot.externalDanmuEnabledRef,
          onBlockAdToggle: snapshot.setBlockAdEnabled,
          onDanmuToggle: snapshot.handleDanmuOperationOptimized,
          onNextEpisode: snapshot.handleNextEpisode,
          artPlayerRef: snapshot.artPlayerRef,
          resumeTimeRef: snapshot.resumeTimeRef,
          customType: supportsHlsJs ? customType : {},
          danmakuConfig: artplayerPluginDanmuku(
            getOptimizedDanmakuConfig(browser.isMobile),
          ),
          chromecastConfig: createChromecastPluginConfig(
            browser.isChrome,
            browser.isIOS,
          ),
          danmuEpisodeNum: snapshot.danmuEpisodeNum,
          onDanmuEpisodeChange: snapshot.onDanmuEpisodeChange,
        });

        snapshot.artPlayerRef.current = new Artplayer(
          playerConfig,
        ) as PlayArtplayer;
        const artPlayer = snapshot.artPlayerRef.current;
        setPlayerInstanceId((id) => id + 1);

        artPlayer.title = buildDisplayTitle(
          snapshot.videoTitle,
          currentEpisodeIndex,
          snapshot.detail?.episodes_titles?.[currentEpisodeIndex],
        );

        let clearReadyDanmuTimer = () => {
          /* bound below */
        };
        installPlayerRuntimeControllers({
          artPlayer,
          supportsHlsJs,
          deviceInfo,
          fragmentPrefetcher,
          dynamicBufferRef,
          fragmentPrefetcherRef,
          playbackQualityMonitorRef,
          superResolutionEnabledRef,
          nextEpisodePrefetchControllerRef,
          latestParamsRef,
          hasUnfailedAlternativeSource:
            coordinator.hasUnfailedAlternativeSource,
          onCleanupTimers: () => clearReadyDanmuTimer(),
        });

        const isActivePlayer = () =>
          latestParamsRef.current.artPlayerRef.current === artPlayer;
        ({ clearReadyDanmuTimer } = bindPlayerEvents({
          artPlayer,
          videoUrl,
          browser,
          isActivePlayer,
          isNearVideoEnd,
          coordinator,
          mediaSessionRef,
          autoPlayFallbackDoneRef,
          bufferStartAtRef,
          lastPlayTimeRef,
          dynamicBufferRef,
          prefetchedEpisodeUrlRef,
          nextEpisodePrefetchControllerRef,
          latestParamsRef,
        }));
      } catch (err) {
        if (!isCurrentInitialization()) return;
        console.error('创建播放器失败:', err);
        coordinator.finishSourceSwitch('播放器初始化失败');
        snapshot.isEpisodeChangingRef.current = false;
        snapshot.setIsVideoLoading(false);
        snapshot.setError('播放器初始化失败');
      }
    };

    const loadAndInit = async () => {
      const snapshot = latestParamsRef.current;
      const expectedVideoUrl =
        snapshot.detail?.episodes &&
        currentEpisodeIndex !== null &&
        currentEpisodeIndex >= 0 &&
        currentEpisodeIndex < snapshot.detail.episodes.length
          ? snapshot.detail.episodes[currentEpisodeIndex]?.trim() || ''
          : null;

      if (expectedVideoUrl !== null && videoUrl.trim() !== expectedVideoUrl) {
        return;
      }

      if (expectedVideoUrl === '') {
        snapshot.setError('视频地址无效');
        return;
      }

      try {
        const [artplayerModules, hlsRuntime, HlsCtor] = await Promise.all([
          loadArtplayerModules(),
          import('../utils/hlsConfig'),
          loadHlsModule(),
        ]);
        if (!isCurrentInitialization()) return;
        await initPlayer(artplayerModules, hlsRuntime, HlsCtor);
      } catch (error) {
        if (!isCurrentInitialization()) return;
        console.error('动态导入 ArtPlayer 失败:', error);
        coordinator.finishSourceSwitch('播放器模块加载失败');
        snapshot.setIsVideoLoading(false);
        snapshot.setError('播放器加载失败');
      }
    };

    void loadAndInit();
    return () => {
      if (initializationGenerationRef.current === generation) {
        initializationGenerationRef.current += 1;
      }
      nextEpisodePrefetchControllerRef.current?.abort();
      nextEpisodePrefetchControllerRef.current = null;
      coordinator.clearMediaLoadingTimeout();
    };
  }, [
    videoUrl,
    artRef,
    loading,
    currentEpisodeIndex,
    mediaSource,
    mediaId,
    customAdFilterCodeRef,
  ]);

  return { playerInstanceId };
}
