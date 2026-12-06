'use client';

import type { MutableRefObject } from 'react';
import { useCallback, useEffect, useRef } from 'react';

import { preloadPlayerModules } from '../utils/artplayerLoader';
import { disposePlayerResources } from '../utils/disposableBag';
import type { PlayerMediaSwitchResult } from '../utils/playerSwitch';
import type {
  DanmakuPluginSnapshot,
  PlayArtplayer,
  SourceChangeOwner,
} from '../utils/playerTypes';

const VIDEO_HAVE_CURRENT_DATA = 2;

export type DanmakuPluginStateSnapshot = DanmakuPluginSnapshot;

/**
 * 播放器生命周期与硬件资源管理：
 * 负责屏幕常亮（Wake Lock）、定时器清理、Artplayer/HLS 销毁、首帧可渲染兜底检测与模块预加载。
 */
export function usePlayerLifecycle(deps: {
  artPlayerRef: MutableRefObject<PlayArtplayer | null>;
  danmuOperationTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
  episodeSwitchTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
  danmuPluginStateRef: MutableRefObject<DanmakuPluginStateSnapshot | null>;
  videoErrorHandlerRef: MutableRefObject<((e: Event) => void) | null>;
  isSourceChangingRef: MutableRefObject<boolean>;
  sourceChangeOwnerRef: MutableRefObject<SourceChangeOwner | null>;
  switchPromiseRef: MutableRefObject<Promise<PlayerMediaSwitchResult> | null>;
  isVideoLoading: boolean;
  setIsVideoLoading: (loading: boolean) => void;
  resetDanmuLoadState: () => void;
  /** 卸载销毁播放器前同步执行的回调（用于确保进度补存早于 artPlayerRef 置空） */
  onBeforeUnmountRef?: MutableRefObject<(() => void) | null>;
}) {
  const {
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
    onBeforeUnmountRef,
  } = deps;

  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  const clearPendingSwitchTimers = useCallback(() => {
    if (danmuOperationTimeoutRef.current) {
      clearTimeout(danmuOperationTimeoutRef.current);
      danmuOperationTimeoutRef.current = null;
    }
    if (episodeSwitchTimeoutRef.current) {
      clearTimeout(episodeSwitchTimeoutRef.current);
      episodeSwitchTimeoutRef.current = null;
    }
  }, [danmuOperationTimeoutRef, episodeSwitchTimeoutRef]);

  const requestWakeLock = useCallback(async () => {
    try {
      if (wakeLockRef.current && !wakeLockRef.current.released) {
        return;
      }
      const wakeLock = navigator.wakeLock;
      if (wakeLock) {
        const sentinel = await wakeLock.request('screen');
        wakeLockRef.current = sentinel;
        const handleSentinelRelease = () => {
          sentinel.removeEventListener('release', handleSentinelRelease);
          if (wakeLockRef.current === sentinel) {
            wakeLockRef.current = null;
          }
        };
        sentinel.addEventListener('release', handleSentinelRelease);
      }
    } catch (err) {
      console.warn('Wake Lock 请求失败:', err);
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      const sentinel = wakeLockRef.current;
      wakeLockRef.current = null;
      if (sentinel && !sentinel.released) {
        await sentinel.release();
      }
    } catch (err) {
      console.warn('Wake Lock 释放失败:', err);
    }
  }, []);

  const cleanupPlayer = useCallback(() => {
    resetDanmuLoadState();
    clearPendingSwitchTimers();
    danmuPluginStateRef.current = null;

    if (artPlayerRef.current) {
      try {
        disposePlayerResources(artPlayerRef.current);
        if (
          typeof artPlayerRef.current.__uiEnhancementsCleanup === 'function'
        ) {
          artPlayerRef.current.__uiEnhancementsCleanup();
        }

        const videoElement = artPlayerRef.current.video as HTMLVideoElement;
        if (videoElement && videoErrorHandlerRef.current) {
          videoElement.removeEventListener(
            'error',
            videoErrorHandlerRef.current,
          );
          videoErrorHandlerRef.current = null;
        }

        const danmukuPlugin =
          artPlayerRef.current.plugins?.artplayerPluginDanmuku;
        if (danmukuPlugin && typeof danmukuPlugin.reset === 'function') {
          danmukuPlugin.reset();
        }

        if (artPlayerRef.current.video.hls) {
          artPlayerRef.current.video.hls.destroy();
        }

        artPlayerRef.current.destroy(false);
        artPlayerRef.current = null;
      } catch (err) {
        console.warn('清理播放器资源时出错:', err);
        artPlayerRef.current = null;
      }
    }
  }, [
    artPlayerRef,
    clearPendingSwitchTimers,
    danmuPluginStateRef,
    resetDanmuLoadState,
    videoErrorHandlerRef,
  ]);

  // 兜底轮询：视频元素已有可渲染帧但加载蒙层未消除时及时隐藏
  useEffect(() => {
    if (!isVideoLoading) return;

    const clearLoadingIfVideoRenderable = () => {
      const video = artPlayerRef.current?.video as HTMLVideoElement | undefined;
      if (
        video &&
        video.readyState >= VIDEO_HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        setIsVideoLoading(false);
      }
    };

    clearLoadingIfVideoRenderable();
    const intervalId = window.setInterval(clearLoadingIfVideoRenderable, 250);
    const timeoutId = window.setTimeout(() => {
      window.clearInterval(intervalId);
    }, 5000);

    return () => {
      window.clearInterval(intervalId);
      window.clearTimeout(timeoutId);
    };
  }, [artPlayerRef, isVideoLoading, setIsVideoLoading]);

  // 提前预加载播放器与 HLS 核心模块
  useEffect(() => {
    preloadPlayerModules();
  }, []);

  // 组件卸载时先同步执行补存回调，再清理定时任务、换源状态、Wake Lock 与播放器实例
  useEffect(() => {
    const runBeforeUnmount = () => {
      onBeforeUnmountRef?.current?.();
    };
    return () => {
      runBeforeUnmount();
      clearPendingSwitchTimers();
      isSourceChangingRef.current = false;
      sourceChangeOwnerRef.current = null;
      switchPromiseRef.current = null;
      void releaseWakeLock();
      cleanupPlayer();
    };
  }, [
    cleanupPlayer,
    clearPendingSwitchTimers,
    isSourceChangingRef,
    onBeforeUnmountRef,
    releaseWakeLock,
    sourceChangeOwnerRef,
    switchPromiseRef,
  ]);

  return {
    requestWakeLock,
    releaseWakeLock,
    cleanupPlayer,
  };
}
