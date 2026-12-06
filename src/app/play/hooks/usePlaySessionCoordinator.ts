'use client';

import { useCallback, useMemo, useRef } from 'react';

import type { DanmakuItemLike } from '../utils/danmakuRuntime';
import type { PlayerMediaSwitchResult } from '../utils/playerSwitch';
import type {
  DanmakuPluginSnapshot,
  PlayArtplayer,
  SourceChangeInitiator,
  SourceChangeOwner,
} from '../utils/playerTypes';

export type PlaySessionPhase =
  | 'idle'
  | 'switching-source'
  | 'switching-episode'
  | 'restoring-record';

/**
 * 播放页会话状态机与协调器：
 * 集中管理播放器实例引用、切换阶段显式迁移、续播点与定时器，
 * 取代分散在各 Hook 间互相踩踏的 7 个裸布尔锁与 23 个零散 ref。
 */
export function usePlaySessionCoordinator() {
  const beforeUnmountProgressSaveRef = useRef<(() => void) | null>(null);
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
  const danmuPluginStateRef = useRef<DanmakuPluginSnapshot | null>(null);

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

  const getPhase = useCallback((): PlaySessionPhase => {
    if (isSourceChangingRef.current) return 'switching-source';
    if (isEpisodeChangingRef.current) return 'switching-episode';
    if (isRestoringFromRecordRef.current) return 'restoring-record';
    return 'idle';
  }, []);

  const beginSourceSwitch = useCallback(
    (by: SourceChangeInitiator, source: string, id: string) => {
      isSourceChangingRef.current = true;
      sourceChangeOwnerRef.current = { by, source, id };
    },
    [],
  );

  const finishSourceSwitch = useCallback(() => {
    isSourceChangingRef.current = false;
    sourceChangeOwnerRef.current = null;
  }, []);

  const beginEpisodeSwitch = useCallback(() => {
    if (isSourceChangingRef.current) return;
    isEpisodeChangingRef.current = true;
    isSkipControllerTriggeredRef.current = false;
    videoEndedHandledRef.current = false;
  }, []);

  const finishEpisodeSwitch = useCallback(() => {
    isEpisodeChangingRef.current = false;
  }, []);

  const beginRecordRestore = useCallback((resumeTime?: number | null) => {
    isRestoringFromRecordRef.current = true;
    if (typeof resumeTime === 'number' && resumeTime > 0) {
      resumeTimeRef.current = resumeTime;
    }
  }, []);

  const finishRecordRestore = useCallback(() => {
    isRestoringFromRecordRef.current = false;
    resumeTimeRef.current = null;
  }, []);

  const clearPendingTimers = useCallback(() => {
    if (danmuOperationTimeoutRef.current) {
      clearTimeout(danmuOperationTimeoutRef.current);
      danmuOperationTimeoutRef.current = null;
    }
    if (episodeSwitchTimeoutRef.current) {
      clearTimeout(episodeSwitchTimeoutRef.current);
      episodeSwitchTimeoutRef.current = null;
    }
  }, []);

  const resetTransitionFlags = useCallback(() => {
    isSourceChangingRef.current = false;
    sourceChangeOwnerRef.current = null;
    isEpisodeChangingRef.current = false;
    isSkipControllerTriggeredRef.current = false;
    videoEndedHandledRef.current = false;
    isRestoringFromRecordRef.current = false;
    switchPromiseRef.current = null;
  }, []);

  const refs = useMemo(
    () => ({
      beforeUnmountProgressSaveRef,
      resumeTimeRef,
      lastVolumeRef,
      lastPlaybackRateRef,
      isRestoringFromRecordRef,
      playRecordKeyRef,
      playRecordAppliedRef,
      lastSaveTimeRef,
      danmuLoadingRef,
      lastDanmuLoadKeyRef,
      loadExternalDanmuRef,
      danmuOperationTimeoutRef,
      episodeSwitchTimeoutRef,
      danmuPluginStateRef,
      isSourceChangingRef,
      sourceChangeOwnerRef,
      isEpisodeChangingRef,
      isSkipControllerTriggeredRef,
      videoEndedHandledRef,
      switchPromiseRef,
      artPlayerRef,
      artRef,
      videoErrorHandlerRef,
    }),
    [],
  );

  return {
    refs,
    getPhase,
    beginSourceSwitch,
    finishSourceSwitch,
    beginEpisodeSwitch,
    finishEpisodeSwitch,
    beginRecordRestore,
    finishRecordRestore,
    clearPendingTimers,
    resetTransitionFlags,
  };
}
