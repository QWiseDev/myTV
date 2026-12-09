import {
  createPlaySessionTransitions,
  type PlaySessionStateRefs,
} from './playSession';

// 构造一组独立的会话状态 ref，无需渲染 Hook
function createRefs(): PlaySessionStateRefs {
  return {
    resumeTimeRef: { current: null },
    isRestoringFromRecordRef: { current: false },
    isSourceChangingRef: { current: false },
    sourceChangeOwnerRef: { current: null },
    isEpisodeChangingRef: { current: false },
    isSkipControllerTriggeredRef: { current: false },
    videoEndedHandledRef: { current: false },
    switchPromiseRef: { current: null },
    danmuOperationTimeoutRef: { current: null },
    episodeSwitchTimeoutRef: { current: null },
  };
}

describe('createPlaySessionTransitions', () => {
  test('claimSourceSwitchForUser 仅在同一目标换源中把 auto 升级为 user', () => {
    const refs = createRefs();
    const t = createPlaySessionTransitions(refs);

    // 未换源时为空操作
    t.claimSourceSwitchForUser('a', '1');
    expect(t.getSourceSwitchOwner()).toBeNull();

    t.beginSourceSwitch('auto', 'a', '1');
    // 目标不同不升级
    t.claimSourceSwitchForUser('b', '2');
    expect(t.getSourceSwitchOwner()).toEqual({
      by: 'auto',
      source: 'a',
      id: '1',
    });

    t.claimSourceSwitchForUser('a', '1');
    expect(t.getSourceSwitchOwner()).toEqual({
      by: 'user',
      source: 'a',
      id: '1',
    });
    expect(t.isSourceSwitching()).toBe(true);
  });

  test('finishSourceSwitch 未处于换源中时为空操作', () => {
    const refs = createRefs();
    const t = createPlaySessionTransitions(refs);
    expect(() => t.finishSourceSwitch()).not.toThrow();
    expect(t.getPhase()).toBe('idle');

    t.beginSourceSwitch('user', 'a', '1');
    t.finishSourceSwitch();
    expect(t.isSourceSwitching()).toBe(false);
    expect(t.getSourceSwitchOwner()).toBeNull();
  });

  test('beginEpisodeSwitch 在换源中不进入切集并返回 false', () => {
    const refs = createRefs();
    const t = createPlaySessionTransitions(refs);
    t.markSkipControllerTriggered();
    t.markVideoEndedHandled();

    t.beginSourceSwitch('user', 'a', '1');
    expect(t.beginEpisodeSwitch()).toBe(false);
    expect(t.isEpisodeSwitching()).toBe(false);
    // 换源中不应重置这两个标记
    expect(t.isSkipControllerTriggered()).toBe(true);
    expect(t.isVideoEndedHandled()).toBe(true);

    t.finishSourceSwitch();
    expect(t.beginEpisodeSwitch()).toBe(true);
    expect(t.isEpisodeSwitching()).toBe(true);
    expect(t.isSkipControllerTriggered()).toBe(false);
    expect(t.isVideoEndedHandled()).toBe(false);
  });

  test('endRecordRestoreFlag 只清恢复标记，保留续播点', () => {
    const refs = createRefs();
    const t = createPlaySessionTransitions(refs);

    t.beginRecordRestore(90);
    expect(t.isRestoringFromRecord()).toBe(true);
    expect(t.getResumeTime()).toBe(90);

    t.endRecordRestoreFlag();
    expect(t.isRestoringFromRecord()).toBe(false);
    expect(t.getResumeTime()).toBe(90);

    t.beginRecordRestore();
    t.finishRecordRestore();
    expect(t.isRestoringFromRecord()).toBe(false);
    expect(t.getResumeTime()).toBeNull();
  });

  test('beginRecordRestore 对非正续播点不覆盖已有值', () => {
    const refs = createRefs();
    const t = createPlaySessionTransitions(refs);
    t.setResumeTime(30);
    t.beginRecordRestore(0);
    expect(t.getResumeTime()).toBe(30);
  });

  test('resetTransitionFlags 清空所有切换标记与 switchPromise', () => {
    const refs = createRefs();
    const t = createPlaySessionTransitions(refs);
    t.beginRecordRestore(10);
    t.beginEpisodeSwitch();
    t.beginSourceSwitch('auto', 'a', '1');
    t.markSkipControllerTriggered();
    t.markVideoEndedHandled();
    refs.switchPromiseRef.current = Promise.resolve() as never;

    t.resetTransitionFlags();
    expect(t.getPhase()).toBe('idle');
    expect(t.getSourceSwitchOwner()).toBeNull();
    expect(t.isSkipControllerTriggered()).toBe(false);
    expect(t.isVideoEndedHandled()).toBe(false);
    expect(refs.switchPromiseRef.current).toBeNull();
  });
});
