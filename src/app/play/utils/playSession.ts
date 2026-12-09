import type { MutableRefObject } from 'react';

import type { PlayerMediaSwitchResult } from './playerSwitch';
import type { SourceChangeInitiator, SourceChangeOwner } from './playerTypes';

type TimerId = ReturnType<typeof setTimeout>;

/** 单个定时器槽：会话内定时器只能通过槽读写，不再直接操作 ref */
export interface TimerSlot {
  get: () => TimerId | null;
  set: (id: TimerId | null) => void;
  /** 清除并置空；为空时为空操作 */
  clear: () => void;
}

export function createRefTimerSlot(
  ref: MutableRefObject<TimerId | null>,
): TimerSlot {
  return {
    get: () => ref.current,
    set: (id) => {
      ref.current = id;
    },
    clear: () => {
      if (ref.current) {
        clearTimeout(ref.current);
        ref.current = null;
      }
    },
  };
}

export type PlaySessionPhase =
  | 'idle'
  | 'switching-source'
  | 'switching-episode'
  | 'restoring-record';

/** 会话状态 ref 集合：唯一允许被状态迁移方法写入的位置 */
export interface PlaySessionStateRefs {
  resumeTimeRef: MutableRefObject<number | null>;
  isRestoringFromRecordRef: MutableRefObject<boolean>;
  isSourceChangingRef: MutableRefObject<boolean>;
  sourceChangeOwnerRef: MutableRefObject<SourceChangeOwner | null>;
  isEpisodeChangingRef: MutableRefObject<boolean>;
  isSkipControllerTriggeredRef: MutableRefObject<boolean>;
  videoEndedHandledRef: MutableRefObject<boolean>;
  switchPromiseRef: MutableRefObject<Promise<PlayerMediaSwitchResult> | null>;
  danmuOperationTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
  episodeSwitchTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
}

/** 播放会话状态迁移方法：Hooks 与 utils 统一通过这些方法修改会话状态，禁止直接写 ref */
export interface PlaySessionTransitions {
  getPhase: () => PlaySessionPhase;
  isSourceSwitching: () => boolean;
  getSourceSwitchOwner: () => SourceChangeOwner | null;
  beginSourceSwitch: (
    by: SourceChangeInitiator,
    source: string,
    id: string,
  ) => void;
  /** 同一目标换源进行中时，用户主动点击则把归属升级为 user（不重启切换） */
  claimSourceSwitchForUser: (source: string, id: string) => void;
  /** 结束换源；未处于换源中时为空操作 */
  finishSourceSwitch: () => void;
  /** 开始切集；换源进行中时不标记，返回是否实际进入切集阶段 */
  beginEpisodeSwitch: () => boolean;
  finishEpisodeSwitch: () => void;
  isEpisodeSwitching: () => boolean;
  markSkipControllerTriggered: () => void;
  clearSkipControllerTriggered: () => void;
  isSkipControllerTriggered: () => boolean;
  markVideoEndedHandled: () => void;
  resetVideoEndedHandled: () => void;
  isVideoEndedHandled: () => boolean;
  /** 进入恢复记录阶段；resumeTime > 0 时同时写入续播点 */
  beginRecordRestore: (resumeTime?: number | null) => void;
  /** 恢复完成：清除恢复标记与续播点 */
  finishRecordRestore: () => void;
  /** 仅清除恢复标记，保留续播点（交由目标集 canplay 消费） */
  endRecordRestoreFlag: () => void;
  isRestoringFromRecord: () => boolean;
  setResumeTime: (time: number | null) => void;
  getResumeTime: () => number | null;
  danmuOperationTimer: TimerSlot;
  episodeSwitchTimer: TimerSlot;
  clearPendingTimers: () => void;
  resetTransitionFlags: () => void;
}

export function createPlaySessionTransitions(
  refsOrGetter: PlaySessionStateRefs | (() => PlaySessionStateRefs),
): PlaySessionTransitions {
  // 支持传入 getter，便于 hook 在渲染期创建 transitions 时不直接传递 ref（react-hooks/refs）
  const refs =
    typeof refsOrGetter === 'function' ? refsOrGetter() : refsOrGetter;
  const finishSourceSwitch = () => {
    if (
      !refs.isSourceChangingRef.current &&
      !refs.sourceChangeOwnerRef.current
    ) {
      return;
    }
    refs.isSourceChangingRef.current = false;
    refs.sourceChangeOwnerRef.current = null;
  };
  const danmuOperationTimer = createRefTimerSlot(refs.danmuOperationTimeoutRef);
  const episodeSwitchTimer = createRefTimerSlot(refs.episodeSwitchTimeoutRef);

  return {
    getPhase: () => {
      if (refs.isSourceChangingRef.current) return 'switching-source';
      if (refs.isEpisodeChangingRef.current) return 'switching-episode';
      if (refs.isRestoringFromRecordRef.current) return 'restoring-record';
      return 'idle';
    },
    isSourceSwitching: () => refs.isSourceChangingRef.current,
    getSourceSwitchOwner: () => refs.sourceChangeOwnerRef.current,
    beginSourceSwitch: (by, source, id) => {
      refs.isSourceChangingRef.current = true;
      refs.sourceChangeOwnerRef.current = { by, source, id };
    },
    claimSourceSwitchForUser: (source, id) => {
      const owner = refs.sourceChangeOwnerRef.current;
      if (!refs.isSourceChangingRef.current || !owner) return;
      if (owner.source !== source || owner.id !== id || owner.by === 'user')
        return;
      refs.sourceChangeOwnerRef.current = { by: 'user', source, id };
    },
    finishSourceSwitch,
    beginEpisodeSwitch: () => {
      if (refs.isSourceChangingRef.current) return false;
      refs.isEpisodeChangingRef.current = true;
      refs.isSkipControllerTriggeredRef.current = false;
      refs.videoEndedHandledRef.current = false;
      return true;
    },
    finishEpisodeSwitch: () => {
      refs.isEpisodeChangingRef.current = false;
    },
    isEpisodeSwitching: () => refs.isEpisodeChangingRef.current,
    markSkipControllerTriggered: () => {
      refs.isSkipControllerTriggeredRef.current = true;
    },
    clearSkipControllerTriggered: () => {
      refs.isSkipControllerTriggeredRef.current = false;
    },
    isSkipControllerTriggered: () => refs.isSkipControllerTriggeredRef.current,
    markVideoEndedHandled: () => {
      refs.videoEndedHandledRef.current = true;
    },
    resetVideoEndedHandled: () => {
      refs.videoEndedHandledRef.current = false;
    },
    isVideoEndedHandled: () => refs.videoEndedHandledRef.current,
    beginRecordRestore: (resumeTime) => {
      refs.isRestoringFromRecordRef.current = true;
      if (typeof resumeTime === 'number' && resumeTime > 0) {
        refs.resumeTimeRef.current = resumeTime;
      }
    },
    finishRecordRestore: () => {
      refs.isRestoringFromRecordRef.current = false;
      refs.resumeTimeRef.current = null;
    },
    endRecordRestoreFlag: () => {
      refs.isRestoringFromRecordRef.current = false;
    },
    isRestoringFromRecord: () => refs.isRestoringFromRecordRef.current,
    setResumeTime: (time) => {
      refs.resumeTimeRef.current = time;
    },
    getResumeTime: () => refs.resumeTimeRef.current,
    danmuOperationTimer,
    episodeSwitchTimer,
    clearPendingTimers: () => {
      danmuOperationTimer.clear();
      episodeSwitchTimer.clear();
    },
    resetTransitionFlags: () => {
      refs.isSourceChangingRef.current = false;
      refs.sourceChangeOwnerRef.current = null;
      refs.isEpisodeChangingRef.current = false;
      refs.isSkipControllerTriggeredRef.current = false;
      refs.videoEndedHandledRef.current = false;
      refs.isRestoringFromRecordRef.current = false;
      refs.switchPromiseRef.current = null;
    },
  };
}
