'use client';

import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { useEffect, useRef, useState } from 'react';

import { getHlsPlaybackMode } from '@/lib/hls-playback';
import { loadHlsModule } from '@/lib/media/player-cdn-loader';
import { mediaFallback } from '@/lib/media-fallback';
import { SearchResult } from '@/lib/types';
import { useSyncedRef } from '@/hooks/useSyncedRef';

import { useCustomAdFilterCode } from './useCustomAdFilterCode';
import type { MemoryPressure } from './useMemoryMonitor';
import {
  createArtplayerConfig,
  setupArtplayerGlobals,
} from '../utils/artplayerConfig';
import type { ArtplayerRuntimeModules } from '../utils/artplayerLoader';
import { loadArtplayerModules } from '../utils/artplayerLoader';
import { getOptimizedDanmakuConfig } from '../utils/danmakuConfig';
import type { DanmakuItemLike } from '../utils/danmakuRuntime';
import { attachPlayerDisposableBag } from '../utils/disposableBag';
import type { DynamicBufferController } from '../utils/dynamicBuffer';
import { isLikelyHlsUrl } from '../utils/episodeSourceCheck';
import type { FragmentPrefetcher } from '../utils/fragmentPrefetcher';
import type { PlaybackQualityMonitor } from '../utils/playbackQualityMonitor';
import { detectPlayerBrowserSupport } from '../utils/playerBrowserSupport';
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
  type SourceFailureCoordinator,
  tryReuseExistingPlayer,
} from '../utils/playerSessionLifecycle';
import {
  buildDisplayTitle,
  type PlayerMediaSwitchResult,
} from '../utils/playerSwitch';
import { isNearVideoEnd } from '../utils/playerTimings';
import type {
  DanmakuPluginSnapshot,
  PlayArtplayer,
  PlayerAnalyticsHandlers,
  SourceChangeOwner,
} from '../utils/playerTypes';

export { isNearVideoEnd } from '../utils/playerTimings';
export type { PlayArtplayer } from '../utils/playerTypes';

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
  loadAvailableSources?: () => Promise<boolean>;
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
  analytics: PlayerAnalyticsHandlers;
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
}

export function usePlayerInitializer(params: UsePlayerInitializerParams) {
  const [retry, setRetry] = useState<{
    key: string;
    url: string;
    attempt: number;
  } | null>(null);
  const attempts = useRef<{
    key: string;
    controller: AbortController;
    routes: ReturnType<typeof mediaFallback>;
  } | null>(null);
  const [playerInstanceId, setPlayerInstanceId] = useState(0);
  const latestParamsRef = useSyncedRef(params);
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
  const lazyFailoverSearchAttemptedRef = useRef(false);
  const activeCoordinatorRef = useRef<SourceFailureCoordinator | null>(null);

  const {
    videoUrl: originalUrl,
    loading,
    currentEpisodeIndex,
    currentSource: mediaSource,
    currentId: mediaId,
    artRef,
    memoryPressure: activeMemoryPressure,
  } = params;

  const mediaKey = JSON.stringify([
    mediaSource,
    mediaId,
    currentEpisodeIndex,
    originalUrl,
  ]);
  if (retry && retry.key !== mediaKey) setRetry(null);
  const videoUrl = retry?.key === mediaKey ? retry.url : originalUrl;
  const retryNumber = retry?.key === mediaKey ? retry.attempt : 0;
  useEffect(() => {
    lastPlayTimeRef.current = 0;
    return () => {
      attempts.current?.controller.abort();
      attempts.current = null;
    };
  }, [mediaKey]);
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
    lazyFailoverSearchAttemptedRef.current = false;
    prefetchedEpisodeUrlRef.current = '';
    nextEpisodePrefetchControllerRef.current?.abort();
    nextEpisodePrefetchControllerRef.current = null;
    const isCurrentInitialization = () =>
      initializationGenerationRef.current === generation;

    const baseCoordinator = createSourceFailureCoordinator({
      onTimeout: (notice) => coordinator.handleCurrentSourceFailure(notice),
      mediaSession,
      mediaSessionRef,
      sourceFailureHandledRef,
      mediaLoadingTimeoutRef,
      dynamicBufferRef,
      latestParamsRef,
      lazyFailoverSearchAttemptedRef,
    });

    let handling = false;
    const coordinator = {
      ...baseCoordinator,
      handleCurrentSourceFailure: (
        notice: string,
        options?: { allowAutoSwitch?: boolean; resumeTime?: number },
      ) => {
        const active = latestParamsRef.current;
        const owner = active.sourceChangeOwnerRef.current;
        if (
          options?.allowAutoSwitch === false ||
          (active.isSourceChangingRef.current &&
            owner?.by === 'user' &&
            (owner.source !== active.currentSource ||
              owner.id !== active.currentId))
        ) {
          baseCoordinator.handleCurrentSourceFailure(notice, options);
          return;
        }
        if (
          !isCurrentInitialization() ||
          handling ||
          sourceFailureHandledRef.current
        )
          return;
        handling = true;
        baseCoordinator.clearMediaLoadingTimeout();
        const key = JSON.stringify([
          active.currentSource,
          active.currentId,
          active.currentEpisodeIndex,
          active.videoUrl,
        ]);
        if (attempts.current?.key !== key) {
          const controller = new AbortController();
          attempts.current = {
            key,
            controller,
            routes: mediaFallback(
              {
                url: active.videoUrl,
                source: active.currentSource,
                id: active.currentId,
                episode: active.currentEpisodeIndexRef.current,
                vod: true,
              },
              controller.signal,
            ),
          };
        }
        const attempt = attempts.current;
        const liveTime = active.artPlayerRef.current?.currentTime;
        const time =
          typeof options?.resumeTime === 'number' &&
          Number.isFinite(options.resumeTime) &&
          options.resumeTime > 0
            ? options.resumeTime
            : typeof liveTime === 'number' &&
                Number.isFinite(liveTime) &&
                liveTime > 0
              ? liveTime
              : lastPlayTimeRef.current;
        void attempt.routes
          .next()
          .catch(() => null)
          .then((next) => {
            if (
              !isCurrentInitialization() ||
              attempt.controller.signal.aborted ||
              attempts.current !== attempt
            )
              return;
            const current = latestParamsRef.current;
            if (
              current.sourceChangeOwnerRef.current?.by === 'user' &&
              current.sourceChangeOwnerRef.current !== owner
            )
              return;
            if (!next || next.done) {
              baseCoordinator.handleCurrentSourceFailure(notice, {
                ...options,
                resumeTime: time > 0 ? time : options?.resumeTime,
              });
              return;
            }
            if (time && Number.isFinite(time))
              current.resumeTimeRef.current = time;
            current.cleanupPlayer();
            current.setIsVideoLoading(true);
            setRetry((previous) => ({
              key,
              url: next.value,
              attempt: (previous?.attempt ?? 0) + 1,
            }));
          });
      },
    };
    activeCoordinatorRef.current = coordinator;

    // 复用 Artplayer 切集时，customType.m3u8 与 bindPlayerEvents 仅在首集绑定一次；
    // 通过代理始终委托到最新一集的 coordinator，避免切集后闭包过期导致故障回退/自动换源静默失效。
    const liveCoordinator: SourceFailureCoordinator = {
      showPlayerNotice: (message) =>
        (activeCoordinatorRef.current ?? coordinator).showPlayerNotice(message),
      finishSourceSwitch: (reason) =>
        (activeCoordinatorRef.current ?? coordinator).finishSourceSwitch(
          reason,
        ),
      hasUnfailedAlternativeSource: () =>
        (
          activeCoordinatorRef.current ?? coordinator
        ).hasUnfailedAlternativeSource(),
      clearMediaLoadingTimeout: () =>
        (
          activeCoordinatorRef.current ?? coordinator
        ).clearMediaLoadingTimeout(),
      handleCurrentSourceFailure: (notice, options) =>
        (
          activeCoordinatorRef.current ?? coordinator
        ).handleCurrentSourceFailure(notice, options),
      scheduleMediaLoadingTimeout: (artPlayer, graceExtended) =>
        (
          activeCoordinatorRef.current ?? coordinator
        ).scheduleMediaLoadingTimeout(artPlayer, graceExtended),
    };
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
      const isHlsUrl =
        videoUrl.startsWith('/api/proxy/m3u8?') || isLikelyHlsUrl(videoUrl);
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
          lastPlayTimeRef,
          dynamicBufferRef,
          fragmentPrefetcherRef,
          latestParamsRef,
          coordinator: liveCoordinator,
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
        });

        const options = videoUrl.startsWith('/api/proxy/m3u8?')
          ? { ...playerConfig, type: 'm3u8' }
          : playerConfig;
        snapshot.artPlayerRef.current = new Artplayer(options) as PlayArtplayer;
        const artPlayer = snapshot.artPlayerRef.current;
        setPlayerInstanceId((id) => id + 1);

        artPlayer.title = buildDisplayTitle(
          snapshot.videoTitle,
          currentEpisodeIndex,
          snapshot.detail?.episodes_titles?.[currentEpisodeIndex],
        );

        const disposables = attachPlayerDisposableBag(artPlayer);
        installPlayerRuntimeControllers({
          artPlayer,
          disposables,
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
            liveCoordinator.hasUnfailedAlternativeSource,
        });

        const isActivePlayer = () =>
          latestParamsRef.current.artPlayerRef.current === artPlayer;
        bindPlayerEvents({
          artPlayer,
          disposables,
          videoUrl,
          browser,
          isActivePlayer,
          isNearVideoEnd,
          coordinator: liveCoordinator,
          mediaSessionRef,
          autoPlayFallbackDoneRef,
          bufferStartAtRef,
          lastPlayTimeRef,
          dynamicBufferRef,
          prefetchedEpisodeUrlRef,
          nextEpisodePrefetchControllerRef,
          latestParamsRef,
        });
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

      if (
        expectedVideoUrl !== null &&
        originalUrl.trim() !== expectedVideoUrl
      ) {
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
    originalUrl,
    retryNumber,
    artRef,
    loading,
    currentEpisodeIndex,
    mediaSource,
    mediaId,
    customAdFilterCodeRef,
    latestParamsRef,
  ]);

  return { playerInstanceId };
}
