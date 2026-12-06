import type { MutableRefObject } from 'react';

import { saveDanmakuConfigToStorage } from './danmakuConfig';
import {
  isDanmakuAbortError,
  recoverStoppedDanmaku,
  renderDanmakuList,
  resetDanmakuTimeline,
  showDanmakuErrorNotice,
} from './danmakuRuntime';
import type { DynamicBufferController } from './dynamicBuffer';
import { prefetchNextEpisodeMedia } from './episodePrefetch';
import {
  restoreMutedVolumeOnFirstPlay,
  scheduleAutoPlayWithFallback,
} from './playerAutoPlay';
import {
  isPlaybackAtEpisodeEnd,
  type SourceFailureCoordinator,
} from './playerSessionLifecycle';
import { EXTERNAL_DANMU_LOAD_DELAY_MS } from './playerTimings';
import type { PlayArtplayer } from './playerTypes';
import { applyAllUiEnhancements } from './playerUiEnhancements';
import {
  addSpeedControl,
  createQualityControls,
  type QualityControls,
} from './qualitySelector';
import { getVideoErrorMessage } from './videoErrorMessage';
import type { UsePlayerInitializerParams } from '../hooks/usePlayerInitializer';

const VIDEO_HAVE_CURRENT_DATA = 2;

type DanmakuConfigChange = {
  [key: string]: unknown;
  fontSize?: unknown;
  opacity?: unknown;
  speed?: unknown;
};

function computeForwardBufferedSeconds(
  videoEl: HTMLVideoElement | null | undefined,
  currentTime: number,
): number {
  let forwardBuffered = 0;
  if (!videoEl?.buffered) return forwardBuffered;
  for (let i = 0; i < videoEl.buffered.length; i += 1) {
    if (
      videoEl.buffered.start(i) <= currentTime + 0.5 &&
      videoEl.buffered.end(i) >= currentTime
    ) {
      forwardBuffered = Math.max(
        forwardBuffered,
        videoEl.buffered.end(i) - currentTime,
      );
    }
  }
  return forwardBuffered;
}

/** 临近片尾（或慢源在当前集已基本缓冲完毕的空闲窗口）提前预热下一集清单与前 1~2 个分片 */
function maybePrefetchNextEpisode(deps: {
  artPlayer: PlayArtplayer;
  currentTime: number;
  duration: number;
  isMobile: boolean;
  latestParamsRef: MutableRefObject<UsePlayerInitializerParams>;
  dynamicBufferRef: MutableRefObject<DynamicBufferController | null>;
  prefetchedEpisodeUrlRef: MutableRefObject<string>;
  nextEpisodePrefetchControllerRef: MutableRefObject<AbortController | null>;
}): void {
  const {
    artPlayer,
    currentTime,
    duration,
    isMobile,
    latestParamsRef,
    dynamicBufferRef,
    prefetchedEpisodeUrlRef,
    nextEpisodePrefetchControllerRef,
  } = deps;

  const activeParams = latestParamsRef.current;
  const d = activeParams.detailRef.current;
  const idx = activeParams.currentEpisodeIndexRef.current;
  const nextEpisodeUrl = d?.episodes?.[idx + 1]?.trim();
  const bufferSnapshot = dynamicBufferRef.current?.getSnapshot();
  const remainingSeconds = duration - currentTime;
  const speedTier = bufferSnapshot?.speedTier;
  const isSlowSpeedTier = speedTier === 'slow' || speedTier === 'very_slow';
  const videoEl = (artPlayer.video || artPlayer.$video) as
    | HTMLVideoElement
    | null
    | undefined;
  const forwardBuffered = computeForwardBufferedSeconds(videoEl, currentTime);

  const shouldPrefetchNextEpisode = isSlowSpeedTier
    ? remainingSeconds <= 60 &&
      (currentTime + forwardBuffered >= duration - 5 ||
        (remainingSeconds <= 45 && forwardBuffered >= 15))
    : remainingSeconds <= 25;

  if (
    nextEpisodeUrl &&
    nextEpisodeUrl !== prefetchedEpisodeUrlRef.current &&
    duration >= 60 &&
    currentTime > 0 &&
    remainingSeconds > 1 &&
    shouldPrefetchNextEpisode &&
    !artPlayer.paused &&
    activeParams.memoryPressure === 'low' &&
    bufferSnapshot?.strategy !== 'balanced'
  ) {
    prefetchedEpisodeUrlRef.current = nextEpisodeUrl;
    nextEpisodePrefetchControllerRef.current?.abort();
    const controller = new AbortController();
    nextEpisodePrefetchControllerRef.current = controller;
    void prefetchNextEpisodeMedia(nextEpisodeUrl, {
      sourceKey: activeParams.currentSource,
      adFilterType: activeParams.currentSource,
      signal: controller.signal,
      speedTier,
      isMobile,
    });
  }
}

/**
 * 为新建的 Artplayer 实例绑定全量事件监听（就绪控件、弹幕延迟加载、起播恢复、
 * 播放/暂停/片尾连播、埋点、进度持久化、下集预热与原生 `<video>` 错误兜底）。
 */
export function bindPlayerEvents(deps: {
  artPlayer: PlayArtplayer;
  videoUrl: string;
  browser: {
    isIOS: boolean;
    isSafari: boolean;
    isMobile: boolean;
    isWebKit: boolean;
  };
  isActivePlayer: () => boolean;
  isNearVideoEnd: (currentTime: number, duration: number) => boolean;
  coordinator: SourceFailureCoordinator;
  mediaSessionRef: MutableRefObject<number>;
  autoPlayFallbackDoneRef: MutableRefObject<boolean>;
  bufferStartAtRef: MutableRefObject<number>;
  lastPlayTimeRef: MutableRefObject<number>;
  dynamicBufferRef: MutableRefObject<DynamicBufferController | null>;
  prefetchedEpisodeUrlRef: MutableRefObject<string>;
  nextEpisodePrefetchControllerRef: MutableRefObject<AbortController | null>;
  latestParamsRef: MutableRefObject<UsePlayerInitializerParams>;
}): { clearReadyDanmuTimer: () => void } {
  const {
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
  } = deps;

  let readyDanmuTimer: ReturnType<typeof setTimeout> | null = null;
  let lastDanmakuRecoverAt = 0;

  const clearReadyDanmuTimer = () => {
    if (readyDanmuTimer) {
      clearTimeout(readyDanmuTimer);
      readyDanmuTimer = null;
    }
  };

  coordinator.scheduleMediaLoadingTimeout(artPlayer);

  const videoElement = artPlayer.video as HTMLVideoElement;
  const clearVideoLoadingWhenRenderable = (reason: string) => {
    if (!isActivePlayer()) return false;
    if (
      videoElement.readyState >= VIDEO_HAVE_CURRENT_DATA &&
      videoElement.videoWidth > 0 &&
      videoElement.videoHeight > 0
    ) {
      coordinator.clearMediaLoadingTimeout();
      latestParamsRef.current.setIsVideoLoading(false);
      coordinator.finishSourceSwitch(reason);
      return true;
    }
    return false;
  };
  const videoRenderableHandler = () => {
    clearVideoLoadingWhenRenderable('视频原生事件可渲染');
  };

  videoElement.addEventListener('loadeddata', videoRenderableHandler, {
    once: true,
  });
  videoElement.addEventListener('canplay', videoRenderableHandler, {
    once: true,
  });
  videoElement.addEventListener('playing', videoRenderableHandler, {
    once: true,
  });
  queueMicrotask(() => {
    clearVideoLoadingWhenRenderable('视频已可渲染');
  });

  const videoErrorHandler = (e: Event) => {
    if (!isActivePlayer()) return;
    const video = e.target as HTMLVideoElement;
    const error = video.error;
    if (!error) return;

    console.error('视频元素错误:', {
      code: error.code,
      message: error.message,
      videoUrl: video.currentSrc || video.src,
    });

    latestParamsRef.current.analytics.handlePlayerError(
      'video_element_error',
      error.message,
      { error_code: error.code },
    );

    latestParamsRef.current.setIsVideoLoading(false);
    coordinator.clearMediaLoadingTimeout();

    if (videoElement.ended) return;
    coordinator.handleCurrentSourceFailure(getVideoErrorMessage(error), {
      allowAutoSwitch: !isPlaybackAtEpisodeEnd(videoElement),
    });
  };

  latestParamsRef.current.videoErrorHandlerRef.current = videoErrorHandler;
  videoElement.addEventListener('error', videoErrorHandler);

  applyAllUiEnhancements(latestParamsRef.current.artPlayerRef);

  artPlayer.on('ready', async () => {
    if (!isActivePlayer()) return;
    const activeParams = latestParamsRef.current;
    coordinator.clearMediaLoadingTimeout();
    activeParams.setError(null);

    try {
      const qualityArt = artPlayer as PlayArtplayer & {
        __qualityControls?: QualityControls;
      };

      if (!qualityArt.__qualityControls) {
        const qualityControls = createQualityControls(
          artPlayer,
          (fromLabel, toLabel) =>
            latestParamsRef.current.analytics.handleQualityChange(
              fromLabel,
              toLabel,
            ),
        );
        qualityArt.__qualityControls = qualityControls;
        const cleanupSpeed = addSpeedControl(artPlayer);

        const originalDestroy = artPlayer.destroy;
        artPlayer.destroy = function (removeHtml?: boolean) {
          qualityControls.dispose();
          cleanupSpeed?.();
          return originalDestroy.call(this, removeHtml);
        };
      }

      qualityArt.__qualityControls.sync();
    } catch (error) {
      console.warn('⚠️ 初始化控制栏画质/倍速按钮失败:', error);
    }

    if (browser.isIOS || browser.isSafari) {
      restoreMutedVolumeOnFirstPlay(artPlayer, {
        isActivePlayer,
        lastVolumeRef: activeParams.lastVolumeRef,
      });
    }

    if (activeParams.externalDanmuEnabledRef.current) {
      clearReadyDanmuTimer();
      readyDanmuTimer = setTimeout(async () => {
        readyDanmuTimer = null;
        const currentParams = latestParamsRef.current;
        if (!isActivePlayer() || !currentParams.externalDanmuEnabledRef.current)
          return;

        try {
          const loadDanmuFn = currentParams.loadExternalDanmuRef.current;
          if (!loadDanmuFn) {
            console.warn('⚠️ loadExternalDanmu 函数未初始化');
            return;
          }
          if (!artPlayer.plugins?.artplayerPluginDanmuku) return;

          const danmaku = await loadDanmuFn();
          if (
            !isActivePlayer() ||
            !latestParamsRef.current.externalDanmuEnabledRef.current
          ) {
            return;
          }

          renderDanmakuList(artPlayer, danmaku, {
            preserveHidden: true,
            showNotice: true,
          });
        } catch (error) {
          if (
            !isActivePlayer() ||
            !latestParamsRef.current.externalDanmuEnabledRef.current
          ) {
            return;
          }
          if (isDanmakuAbortError(error)) return;
          console.error('加载外部弹幕失败:', error);
          showDanmakuErrorNotice(artPlayer, error);
        }
      }, EXTERNAL_DANMU_LOAD_DELAY_MS);
    }

    artPlayer.on('artplayerPluginDanmuku:show', () => {
      if (!isActivePlayer()) return;
      localStorage.setItem('danmaku_visible', 'true');
    });

    artPlayer.on('artplayerPluginDanmuku:hide', () => {
      if (!isActivePlayer()) return;
      localStorage.setItem('danmaku_visible', 'false');
    });

    artPlayer.on(
      'artplayerPluginDanmuku:config',
      (option: DanmakuConfigChange) => {
        if (!isActivePlayer()) return;
        saveDanmakuConfigToStorage(option);
      },
    );
  });

  artPlayer.on('play', () => {
    if (!isActivePlayer()) return;
    latestParamsRef.current.requestWakeLock();
    latestParamsRef.current.analytics.handlePlay(artPlayer.currentTime || 0);
  });

  artPlayer.on('pause', () => {
    if (!isActivePlayer()) return;
    latestParamsRef.current.releaseWakeLock();
    const currentTime = artPlayer.currentTime || 0;
    const duration = artPlayer.duration || 0;

    if (!isNearVideoEnd(currentTime, duration)) {
      latestParamsRef.current.saveCurrentPlayProgress();
    }

    latestParamsRef.current.analytics.handlePause(currentTime, 'user');
  });

  const handleVideoEnded = () => {
    if (!isActivePlayer()) return;
    const activeParams = latestParamsRef.current;
    activeParams.releaseWakeLock();
    activeParams.analytics.trackProgress(100);

    if (!isActivePlayer()) return;
    const idx = activeParams.currentEpisodeIndexRef.current;
    const endedSession = mediaSessionRef.current;
    const isStillOnEndedEpisode = () =>
      isActivePlayer() &&
      mediaSessionRef.current === endedSession &&
      latestParamsRef.current.currentEpisodeIndexRef.current === idx;

    if (activeParams.videoEndedHandledRef.current) return;

    if (activeParams.isSkipControllerTriggeredRef.current) {
      activeParams.videoEndedHandledRef.current = true;
      setTimeout(() => {
        if (isStillOnEndedEpisode()) {
          latestParamsRef.current.isSkipControllerTriggeredRef.current = false;
        }
      }, 2000);
      return;
    }

    const d = activeParams.detailRef.current;
    if (d && d.episodes && idx < d.episodes.length - 1) {
      activeParams.videoEndedHandledRef.current = true;
      setTimeout(() => {
        if (
          isStillOnEndedEpisode() &&
          !latestParamsRef.current.isSourceChangingRef.current
        ) {
          latestParamsRef.current.setCurrentEpisodeIndex(idx + 1);
        }
      }, 1000);
    }
  };

  artPlayer.on('video:ended', handleVideoEnded);

  if (!artPlayer.paused) {
    latestParamsRef.current.requestWakeLock();
  }

  artPlayer.on('video:volumechange', () => {
    if (!isActivePlayer()) return;
    latestParamsRef.current.lastVolumeRef.current = artPlayer.volume;
    latestParamsRef.current.analytics.handleVolumeChange(artPlayer.volume);
  });

  artPlayer.on('video:ratechange', () => {
    if (!isActivePlayer()) return;
    latestParamsRef.current.lastPlaybackRateRef.current =
      artPlayer.playbackRate;
    latestParamsRef.current.analytics.handleSpeedChange(artPlayer.playbackRate);
  });

  artPlayer.on('video:waiting', () => {
    if (!isActivePlayer()) return;
    if (bufferStartAtRef.current === 0) {
      bufferStartAtRef.current = Date.now();
      latestParamsRef.current.analytics.handleBufferStart();
    }
  });

  artPlayer.on('video:playing', () => {
    if (!isActivePlayer()) return;
    if (bufferStartAtRef.current > 0) {
      latestParamsRef.current.analytics.handleBufferEnd(
        Date.now() - bufferStartAtRef.current,
      );
      bufferStartAtRef.current = 0;
    }
  });

  artPlayer.on('fullscreen', (flag: boolean) => {
    if (!isActivePlayer()) return;
    latestParamsRef.current.analytics.handleFullscreenToggle(!!flag);
  });

  artPlayer.on('video:canplay', () => {
    if (!isActivePlayer()) return;
    const activeParams = latestParamsRef.current;
    coordinator.clearMediaLoadingTimeout();
    activeParams.setIsVideoLoading(false);
    coordinator.finishSourceSwitch('视频可播放');
    activeParams.videoEndedHandledRef.current = false;

    let restoredFromRecord = false;
    if (
      activeParams.resumeTimeRef.current &&
      activeParams.resumeTimeRef.current > 0
    ) {
      try {
        const duration = artPlayer.duration || 0;
        let target = activeParams.resumeTimeRef.current;

        if (duration && !Number.isNaN(duration) && duration > 0) {
          if (target >= duration - 2) {
            target = Math.max(0, duration - 5);
          }
        }

        const targetVideo = artPlayer.video || artPlayer.$video;
        if (targetVideo) {
          targetVideo.currentTime = target;
        }
        artPlayer.currentTime = target;
        resetDanmakuTimeline(artPlayer);

        activeParams.resumeTimeRef.current = null;
        restoredFromRecord = true;
      } catch (err) {
        console.error('❌ 恢复播放进度失败:', err);
        activeParams.resumeTimeRef.current = null;
      }
    }

    if (restoredFromRecord || !activeParams.resumeTimeRef.current) {
      activeParams.isRestoringFromRecordRef.current = false;
    }

    if (!autoPlayFallbackDoneRef.current) {
      autoPlayFallbackDoneRef.current = true;
      scheduleAutoPlayWithFallback(artPlayer, {
        isActivePlayer,
        lastVolumeRef: activeParams.lastVolumeRef,
      });

      setTimeout(() => {
        if (!isActivePlayer()) return;
        const currentParams = latestParamsRef.current;
        if (
          Math.abs(artPlayer.volume - currentParams.lastVolumeRef.current) >
          0.01
        ) {
          artPlayer.volume = currentParams.lastVolumeRef.current;
        }
        if (
          Math.abs(
            artPlayer.playbackRate - currentParams.lastPlaybackRateRef.current,
          ) > 0.01 &&
          browser.isWebKit
        ) {
          artPlayer.playbackRate = currentParams.lastPlaybackRateRef.current;
        }
        artPlayer.notice.show = '';
      }, 0);
    }

    activeParams.setIsVideoLoading(false);
    coordinator.finishSourceSwitch('播放器就绪');

    if (activeParams.isEpisodeChangingRef.current) {
      activeParams.isEpisodeChangingRef.current = false;
    }
  });

  artPlayer.on('error', (err: unknown) => {
    if (!isActivePlayer()) return;
    console.error('播放器错误:', err);

    coordinator.clearMediaLoadingTimeout();
    latestParamsRef.current.setIsVideoLoading(false);

    if (artPlayer.currentTime > 0) {
      coordinator.handleCurrentSourceFailure('播放失败，请切换其他播放源', {
        allowAutoSwitch: false,
      });
      return;
    }

    coordinator.handleCurrentSourceFailure('播放失败，没有更多播放源了');
  });

  artPlayer.on('video:timeupdate', () => {
    if (!isActivePlayer()) return;
    const activeParams = latestParamsRef.current;
    const currentTime = artPlayer.currentTime || 0;
    const duration = artPlayer.duration || 0;

    lastPlayTimeRef.current = currentTime;
    activeParams.throttledTimeUpdate(duration);
    lastDanmakuRecoverAt = recoverStoppedDanmaku(
      artPlayer,
      Date.now(),
      lastDanmakuRecoverAt,
    );

    const saveNow = Date.now();
    const interval =
      process.env.NEXT_PUBLIC_STORAGE_TYPE === 'upstash' ? 30000 : 10000;

    const isNearEnd = isNearVideoEnd(currentTime, duration);
    if (
      saveNow - activeParams.lastSaveTimeRef.current > interval &&
      !isNearEnd
    ) {
      activeParams.saveCurrentPlayProgress();
      activeParams.lastSaveTimeRef.current = saveNow;
    }

    maybePrefetchNextEpisode({
      artPlayer,
      currentTime,
      duration,
      isMobile: browser.isMobile,
      latestParamsRef,
      dynamicBufferRef,
      prefetchedEpisodeUrlRef,
      nextEpisodePrefetchControllerRef,
    });
  });

  artPlayer.on('video:seeked', () => {
    if (!isActivePlayer()) return;
    resetDanmakuTimeline(artPlayer);
    const to = artPlayer.currentTime || 0;
    latestParamsRef.current.analytics.handleSeek(lastPlayTimeRef.current, to);
    lastPlayTimeRef.current = to;
  });

  if (artPlayer.video) {
    latestParamsRef.current.ensureVideoSource(
      artPlayer.video as HTMLVideoElement,
      videoUrl,
    );
  }

  return { clearReadyDanmuTimer };
}
