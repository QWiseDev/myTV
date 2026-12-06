import type { MutableRefObject } from 'react';

import artplayerPluginChromecast from '@/lib/artplayer-plugin-chromecast';

import {
  type DynamicBufferController,
  installDynamicBuffer,
} from './dynamicBuffer';
import {
  createFragmentPrefetcher,
  type FragmentPrefetcher,
} from './fragmentPrefetcher';
import { appendSourceFragmentParam } from './fragmentUrlParams';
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
import type { PlayArtplayer } from './playerTypes';
import { isSourceHistoricallySlow } from './sourceSpeedHistory';
import { installSuperResolution } from './superResolution';
import type { UsePlayerInitializerParams } from '../hooks/usePlayerInitializer';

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
  dynamicBufferRef: MutableRefObject<DynamicBufferController | null>;
  fragmentPrefetcherRef: MutableRefObject<FragmentPrefetcher | null>;
  latestParamsRef: MutableRefObject<UsePlayerInitializerParams>;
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
              if (video.ended) return;
              const nearEnd = isPlaybackAtEpisodeEnd(video);
              coordinator.handleCurrentSourceFailure(displayMessage, {
                allowAutoSwitch: !nearEnd,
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

/** 挂载超分、动态缓冲、播放质量监控，并在 artPlayer.destroy 时统一释放资源 */
export function installPlayerRuntimeControllers(deps: {
  artPlayer: PlayArtplayer;
  supportsHlsJs: boolean;
  deviceInfo: { isMobile: boolean; isIOS: boolean; isIOS13: boolean };
  fragmentPrefetcher: FragmentPrefetcher;
  dynamicBufferRef: MutableRefObject<DynamicBufferController | null>;
  fragmentPrefetcherRef: MutableRefObject<FragmentPrefetcher | null>;
  playbackQualityMonitorRef: MutableRefObject<PlaybackQualityMonitor | null>;
  superResolutionEnabledRef: MutableRefObject<boolean>;
  nextEpisodePrefetchControllerRef: MutableRefObject<AbortController | null>;
  latestParamsRef: MutableRefObject<UsePlayerInitializerParams>;
  hasUnfailedAlternativeSource: () => boolean;
  onCleanupTimers: () => void;
}): void {
  const {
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
    hasUnfailedAlternativeSource,
    onCleanupTimers,
  } = deps;

  installSuperResolution(artPlayer, {
    initialEnabled: superResolutionEnabledRef.current,
    onEnabledChange: (nextEnabled) => {
      superResolutionEnabledRef.current = nextEnabled;
    },
  });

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

  const originalDestroyForBuffer = artPlayer.destroy;
  artPlayer.destroy = function (removeHtml?: boolean) {
    onCleanupTimers();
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
    return originalDestroyForBuffer.call(this, removeHtml);
  };
}
