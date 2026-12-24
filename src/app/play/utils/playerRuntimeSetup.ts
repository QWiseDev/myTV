import type { MutableRefObject } from 'react';

import artplayerPluginChromecast from '@/lib/artplayer-plugin-chromecast';
import { appendSourceFragmentParam } from '@/lib/media/fragment-url-params';

import type { DisposableBag } from './disposableBag';
import {
  type DynamicBufferController,
  installDynamicBuffer,
} from './dynamicBuffer';
import {
  createFragmentPrefetcher,
  type FragmentPrefetcher,
} from './fragmentPrefetcher';
import { createAdFilterHlsLoader } from './hlsAdFilterLoader';
import type { HlsRuntimeInstance } from './hlsConfig';
import {
  installPlaybackQualityMonitor,
  type PlaybackQualityMonitor,
} from './playbackQualityMonitor';
import {
  isPlaybackAtEpisodeEnd,
  type SourceFailureCoordinator,
} from './playerSessionLifecycle';
import type { PlayArtplayer, PlayerRuntimeHost } from './playerTypes';
import { isSourceHistoricallySlow } from './sourceSpeedHistory';
import { installSuperResolution } from './superResolution';

export type HlsConstructor = typeof import('hls.js').default;
export type HlsConfigRuntime = typeof import('./hlsConfig');
type HlsMediaVideo = HTMLVideoElement & {
  hls?: HlsRuntimeInstance | null;
};

/** 创建自适应 HLS `customType.m3u8` 处理器与对应分片预取器 */
export function createAdaptiveHlsRuntime(deps: {
  Hls: HlsConstructor;
  hlsRuntime: HlsConfigRuntime;
  deviceInfo: { isMobile: boolean; isIOS: boolean; isIOS13: boolean };
  currentSource: string;
  blockAdEnabledRef: MutableRefObject<boolean>;
  customAdFilterCodeRef: MutableRefObject<string>;
  mediaSessionRef: MutableRefObject<number>;
  lastPlayTimeRef?: MutableRefObject<number>;
  dynamicBufferRef: MutableRefObject<DynamicBufferController | null>;
  fragmentPrefetcherRef: MutableRefObject<FragmentPrefetcher | null>;
  latestParamsRef: MutableRefObject<PlayerRuntimeHost>;
  coordinator: SourceFailureCoordinator;
}) {
  const {
    Hls,
    hlsRuntime,
    deviceInfo,
    currentSource,
    blockAdEnabledRef,
    customAdFilterCodeRef,
    mediaSessionRef,
    lastPlayTimeRef,
    dynamicBufferRef,
    fragmentPrefetcherRef,
    latestParamsRef,
    coordinator,
  } = deps;

  const { handleHlsError, initAdaptiveHls } = hlsRuntime;

  fragmentPrefetcherRef.current?.dispose();
  const fragmentPrefetcher = createFragmentPrefetcher({
    isMobile: deviceInfo.isMobile,
    getSignals: () => {
      const snapshot = dynamicBufferRef.current?.getSnapshot();
      if (!snapshot) return null;
      return {
        speedTier: snapshot.speedTier,
        memoryPressure: snapshot.memoryPressure,
        strategy: snapshot.strategy,
      };
    },
    isHistoricallySlow: () =>
      isSourceHistoricallySlow(latestParamsRef.current.currentSource),
    resolveUrl: (rawUrl) =>
      appendSourceFragmentParam(latestParamsRef.current.currentSource, rawUrl),
  });
  fragmentPrefetcherRef.current = fragmentPrefetcher;

  const CustomHlsJsLoader = createAdFilterHlsLoader(Hls, {
    blockAdEnabledRef,
    customAdFilterCodeRef,
    source: currentSource,
    getSource: () => latestParamsRef.current.currentSource,
    fragmentPrefetcher,
  });

  const customType = {
    m3u8(video: HTMLVideoElement, url: string) {
      const hlsSession = mediaSessionRef.current;
      let hls: HlsRuntimeInstance | null = null;
      const isActiveHlsSession = () =>
        Boolean(hls) &&
        mediaSessionRef.current === hlsSession &&
        latestParamsRef.current.artPlayerRef.current?.video === video &&
        (video as HlsMediaVideo).hls === hls;

      hls = initAdaptiveHls(
        video,
        url,
        {
          deviceInfo,
          blockAdEnabled: blockAdEnabledRef.current,
          customLoader: CustomHlsJsLoader,
          HlsCtor: Hls,
        },
        latestParamsRef.current.memoryPressure,
        (event, data) => {
          if (!isActiveHlsSession() || !hls) return;
          // 在 handleHlsError 调用 hls.destroy()（会触发 detachMedia → video.load() 清零 currentTime/duration/ended）
          // 之前先快照故障发生时的真实播放位置与片尾状态，避免媒体回退/自动换源丢失续播点从 00:00 重播。
          const preErrorTime =
            Number.isFinite(video.currentTime) && video.currentTime > 0
              ? video.currentTime
              : (lastPlayTimeRef?.current ?? 0);
          const preErrorDuration =
            Number.isFinite(video.duration) && video.duration > 0
              ? video.duration
              : 0;
          const preErrorEnded = Boolean(video.ended);
          const preErrorNearEnd =
            preErrorEnded ||
            isPlaybackAtEpisodeEnd(video) ||
            (preErrorDuration > 0 &&
              preErrorTime > 0 &&
              preErrorDuration - preErrorTime <= 15);
          handleHlsError(event, data, hls, video, (errorMessage: string) => {
            setTimeout(() => {
              if (!isActiveHlsSession()) return;
              const activeParams = latestParamsRef.current;
              coordinator.clearMediaLoadingTimeout();
              activeParams.setLoading(false);
              activeParams.setIsVideoLoading(false);
              console.error('播放失败，详细错误信息:', errorMessage);
              const displayMessage =
                errorMessage.length > 100
                  ? `${errorMessage.substring(0, 100)}...\n\n没有更多播放源了`
                  : errorMessage;
              // 临近片尾/已播完时尾段分片异常不再触发自动换源，避免跳到其他源重播或破坏记录
              if (preErrorEnded || video.ended) return;
              const nearEnd = preErrorNearEnd || isPlaybackAtEpisodeEnd(video);
              coordinator.handleCurrentSourceFailure(displayMessage, {
                allowAutoSwitch: !nearEnd,
                resumeTime: preErrorTime > 0 ? preErrorTime : undefined,
              });
            }, 100);
          });
        },
      );
      if (hls) {
        latestParamsRef.current.ensureVideoSource(video, url);
        dynamicBufferRef.current?.attachHls(hls);
        fragmentPrefetcher.attach(hls, video);
      }
    },
  };

  return { customType, fragmentPrefetcher };
}

/** 创建 Chrome 桌面/安卓投屏插件配置 */
export function createChromecastPluginConfig(
  isChrome: boolean,
  isIOS: boolean,
) {
  if (!isChrome || isIOS) return undefined;
  return artplayerPluginChromecast({
    onStateChange: () => {
      /* no-op */
    },
    onCastAvailable: () => {
      /* no-op */
    },
    onCastStart: () => {
      /* no-op */
    },
    onError: (error) => {
      console.error('Chromecast error:', error);
    },
  });
}

/** 挂载超分、动态缓冲、播放质量监控，并通过统一 DisposableBag 注册资源释放 */
export function installPlayerRuntimeControllers(deps: {
  artPlayer: PlayArtplayer;
  disposables: DisposableBag;
  supportsHlsJs: boolean;
  deviceInfo: { isMobile: boolean; isIOS: boolean; isIOS13: boolean };
  fragmentPrefetcher: FragmentPrefetcher;
  dynamicBufferRef: MutableRefObject<DynamicBufferController | null>;
  fragmentPrefetcherRef: MutableRefObject<FragmentPrefetcher | null>;
  playbackQualityMonitorRef: MutableRefObject<PlaybackQualityMonitor | null>;
  superResolutionEnabledRef: MutableRefObject<boolean>;
  nextEpisodePrefetchControllerRef: MutableRefObject<AbortController | null>;
  latestParamsRef: MutableRefObject<PlayerRuntimeHost>;
  hasUnfailedAlternativeSource: () => boolean;
}): void {
  const {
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
    hasUnfailedAlternativeSource,
  } = deps;

  disposables.add(
    installSuperResolution(artPlayer, {
      initialEnabled: superResolutionEnabledRef.current,
      onEnabledChange: (nextEnabled) => {
        superResolutionEnabledRef.current = nextEnabled;
      },
    }),
  );

  dynamicBufferRef.current?.dispose();
  const dynamicBuffer = supportsHlsJs
    ? installDynamicBuffer(artPlayer, {
        deviceInfo,
        getMemoryPressure: () => latestParamsRef.current.memoryPressure,
        getSourceKey: () => latestParamsRef.current.currentSource,
        getStreamUrl: () => latestParamsRef.current.videoUrl,
        hasAlternativeSource: hasUnfailedAlternativeSource,
      })
    : null;
  dynamicBufferRef.current = dynamicBuffer;

  playbackQualityMonitorRef.current?.dispose();
  const playbackQualityMonitor = installPlaybackQualityMonitor(artPlayer, {
    isSuperResolutionEnabled: () => superResolutionEnabledRef.current,
    isDanmakuActive: () =>
      Boolean(
        latestParamsRef.current.externalDanmuEnabledRef.current &&
        artPlayer.plugins?.artplayerPluginDanmuku &&
        !artPlayer.plugins.artplayerPluginDanmuku.isHide &&
        !artPlayer.plugins.artplayerPluginDanmuku.isStop,
      ),
  });
  playbackQualityMonitorRef.current = playbackQualityMonitor;

  disposables.add(() => {
    nextEpisodePrefetchControllerRef.current?.abort();
    nextEpisodePrefetchControllerRef.current = null;
    dynamicBuffer?.dispose();
    if (dynamicBufferRef.current === dynamicBuffer) {
      dynamicBufferRef.current = null;
    }
    fragmentPrefetcher.dispose();
    if (fragmentPrefetcherRef.current === fragmentPrefetcher) {
      fragmentPrefetcherRef.current = null;
    }
    playbackQualityMonitor.dispose();
    if (playbackQualityMonitorRef.current === playbackQualityMonitor) {
      playbackQualityMonitorRef.current = null;
    }
  });
}
