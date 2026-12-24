'use client';

import type { MutableRefObject } from 'react';
import { useCallback, useEffect, useRef } from 'react';

import { preloadPlayerModules } from '../utils/artplayerLoader';
import { disposePlayerResources } from '../utils/disposableBag';
import type { PlayerMediaSwitchResult } from '../utils/playerSwitch';
import type {
  DanmakuPluginSnapshot,
  PlayArtplayer,
} from '../utils/playerTypes';
import type { PlaySessionTransitions } from '../utils/playSession';

const VIDEO_HAVE_CURRENT_DATA = 2;

export type DanmakuPluginStateSnapshot = DanmakuPluginSnapshot;

/**
 * 播放器生命周期与硬件资源管理：
 * 负责屏幕常亮（Wake Lock）、定时器清理、Artplayer/HLS 销毁、首帧可渲染兜底检测与模块预加载。
 */
export function usePlayerLifecycle(deps: {
  artPlayerRef: MutableRefObject<PlayArtplayer | null>;
  danmuPluginStateRef: MutableRefObject<DanmakuPluginStateSnapshot | null>;
  videoErrorHandlerRef: MutableRefObject<((e: Event) => void) | null>;
  // 定时器清理与换源状态复位统一通过状态迁移方法完成
  transitions: Pick<
    PlaySessionTransitions,
    'clearPendingTimers' | 'finishSourceSwitch'
  >;
  switchPromiseRef: MutableRefObject<Promise<PlayerMediaSwitchResult> | null>;
  isSourceChangingRef?: MutableRefObject<boolean>;
  isVideoLoading: boolean;
  setIsVideoLoading: (loading: boolean) => void;
  resetDanmuLoadState: () => void;
  /** 卸载销毁播放器前同步执行的回调（用于确保进度补存早于 artPlayerRef 置空） */
  onBeforeUnmountRef?: MutableRefObject<(() => void) | null>;
}) {
  const {
    artPlayerRef,
    danmuPluginStateRef,
    videoErrorHandlerRef,
    transitions,
    switchPromiseRef,
    isSourceChangingRef,
    isVideoLoading,
    setIsVideoLoading,
    resetDanmuLoadState,
    onBeforeUnmountRef,
  } = deps;

  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const wakeLockReqIdRef = useRef(0);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      wakeLockReqIdRef.current += 1;
    };
  }, []);

  const clearPendingSwitchTimers = useCallback(() => {
    transitions.clearPendingTimers();
  }, [transitions]);

  const requestWakeLock = useCallback(async () => {
    try {
      // 页面处于后台/不可见或已卸载时，不再申请 Wake Lock
      if (
        unmountedRef.current ||
        (typeof document !== 'undefined' &&
          document.visibilityState !== 'visible')
      ) {
        return;
      }
      if (wakeLockRef.current && !wakeLockRef.current.released) {
        return;
      }
      const wakeLock = navigator.wakeLock;
      if (wakeLock) {
        const reqId = ++wakeLockReqIdRef.current;
        const sentinel = await wakeLock.request('screen');
        // 请求挂起期间若已触发释放、卸载、切后台或被更新请求覆盖，立即释放新拿到的 sentinel
        if (
          reqId !== wakeLockReqIdRef.current ||
          unmountedRef.current ||
          (typeof document !== 'undefined' &&
            document.visibilityState !== 'visible')
        ) {
          await sentinel.release().catch(() => undefined);
          return;
        }
        const previous = wakeLockRef.current;
        wakeLockRef.current = sentinel;
        if (previous && previous !== sentinel && !previous.released) {
          void previous.release().catch(() => undefined);
        }
        const handleSentinelRelease = () => {
          sentinel.removeEventListener('release', handleSentinelRelease);
          if (wakeLockRef.current === sentinel) {
            wakeLockRef.current = null;
          }
        };
        sentinel.addEventListener('release', handleSentinelRelease);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') {
        return;
      }
      console.warn('Wake Lock 请求失败:', err);
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      wakeLockReqIdRef.current += 1;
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
      // 换源拉取详情期间旧视频元素仍保持可渲染帧，此时不可提前消除加载蒙层
      if (isSourceChangingRef?.current) return;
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
  }, [artPlayerRef, isSourceChangingRef, isVideoLoading, setIsVideoLoading]);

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
      transitions.finishSourceSwitch();
      switchPromiseRef.current = null;
      void releaseWakeLock();
      cleanupPlayer();
    };
  }, [
    cleanupPlayer,
    clearPendingSwitchTimers,
    onBeforeUnmountRef,
    releaseWakeLock,
    switchPromiseRef,
    transitions,
  ]);

  return {
    requestWakeLock,
    releaseWakeLock,
    cleanupPlayer,
  };
}
