'use client';

import { useCallback, useMemo, useRef } from 'react';

import type { PlayerMediaSwitchResult } from '../utils/playerSwitch';
import type {
  DanmakuPluginSnapshot,
  PlayArtplayer,
  SourceChangeOwner,
} from '../utils/playerTypes';
import {
  createPlaySessionTransitions,
  type PlaySessionTransitions,
} from '../utils/playSession';

// 阶段类型统一定义在 playSession.ts，此处再导出以兼容既有导入路径
export type {
  PlaySessionPhase,
  PlaySessionTransitions,
} from '../utils/playSession';

/**
 * 播放页会话状态机与协调器：
 * 集中管理播放器实例引用、切换阶段显式迁移、续播点与定时器。
 * 状态迁移逻辑下沉到纯函数 createPlaySessionTransitions，便于 utils 层与测试直接复用。
 */
export function usePlaySessionCoordinator() {
  // 卸载前保存进度回调由 PlayPageClient 持有（usePlayerLifecycle 消费），此处不再重复定义
  const resumeTimeRef = useRef<number | null>(null);
  const lastVolumeRef = useRef<number>(0.7);
  const lastPlaybackRateRef = useRef<number>(1.0);
  const isRestoringFromRecordRef = useRef(false);
  const playRecordKeyRef = useRef<string | null>(null);
  const playRecordAppliedRef = useRef(false);
  const lastSaveTimeRef = useRef<number>(0);

  const danmuLoadingRef = useRef<boolean>(false);
  const lastDanmuLoadKeyRef = useRef<string>('');
  // loadExternalDanmuRef 由 PlayPageClient 通过 useSyncedRef 维护，此处移除未被使用的副本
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

  const refs = useMemo(
    () => ({
      resumeTimeRef,
      lastVolumeRef,
      lastPlaybackRateRef,
      isRestoringFromRecordRef,
      playRecordKeyRef,
      playRecordAppliedRef,
      lastSaveTimeRef,
      danmuLoadingRef,
      lastDanmuLoadKeyRef,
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

  // refs 引用恒定，transitions 在组件生命周期内同样稳定，可安全放入依赖数组
  const transitions = useMemo<PlaySessionTransitions>(
    () => createPlaySessionTransitions(() => refs),
    [refs],
  );

  const resetPlayRecordSync = useCallback(() => {
    playRecordKeyRef.current = null;
    playRecordAppliedRef.current = false;
  }, []);

  return {
    refs,
    transitions,
    resetPlayRecordSync,
    // 以下平铺字段保留向后兼容（现有测试与调用方按名解构）
    getPhase: transitions.getPhase,
    beginSourceSwitch: transitions.beginSourceSwitch,
    finishSourceSwitch: transitions.finishSourceSwitch,
    beginEpisodeSwitch: transitions.beginEpisodeSwitch,
    finishEpisodeSwitch: transitions.finishEpisodeSwitch,
    beginRecordRestore: transitions.beginRecordRestore,
    finishRecordRestore: transitions.finishRecordRestore,
    clearPendingTimers: transitions.clearPendingTimers,
    resetTransitionFlags: transitions.resetTransitionFlags,
  };
}
