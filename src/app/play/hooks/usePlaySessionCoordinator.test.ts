import { renderHook } from '@testing-library/react';

import { usePlaySessionCoordinator } from './usePlaySessionCoordinator';

describe('usePlaySessionCoordinator', () => {
  test('tracks transition phase priority and resets flags cleanly', () => {
    const { result } = renderHook(() => usePlaySessionCoordinator());
    const { refs, getPhase, resetTransitionFlags } = result.current;

    expect(getPhase()).toBe('idle');

    refs.isRestoringFromRecordRef.current = true;
    expect(getPhase()).toBe('restoring-record');

    refs.isEpisodeChangingRef.current = true;
    expect(getPhase()).toBe('switching-episode');

    refs.isSourceChangingRef.current = true;
    refs.sourceChangeOwnerRef.current = {
      by: 'user',
      source: 'site-a',
      id: '1',
    };
    expect(getPhase()).toBe('switching-source');

    resetTransitionFlags();
    expect(getPhase()).toBe('idle');
    expect(refs.sourceChangeOwnerRef.current).toBeNull();
  });

  test('clearPendingTimers clears both danmu and episode switch timers', () => {
    jest.useFakeTimers();
    const cb1 = jest.fn();
    const cb2 = jest.fn();
    const { result } = renderHook(() => usePlaySessionCoordinator());
    const { refs, clearPendingTimers } = result.current;

    refs.danmuOperationTimeoutRef.current = setTimeout(
      cb1,
      300,
    ) as unknown as NodeJS.Timeout;
    refs.episodeSwitchTimeoutRef.current = setTimeout(
      cb2,
      800,
    ) as unknown as NodeJS.Timeout;

    clearPendingTimers();
    jest.advanceTimersByTime(1000);

    expect(cb1).not.toHaveBeenCalled();
    expect(cb2).not.toHaveBeenCalled();
    expect(refs.danmuOperationTimeoutRef.current).toBeNull();
    expect(refs.episodeSwitchTimeoutRef.current).toBeNull();
    jest.useRealTimers();
  });

  test('supports explicit state transition methods for source/episode/record phases', () => {
    const { result } = renderHook(() => usePlaySessionCoordinator());
    const {
      refs,
      getPhase,
      beginSourceSwitch,
      finishSourceSwitch,
      beginEpisodeSwitch,
      finishEpisodeSwitch,
      beginRecordRestore,
      finishRecordRestore,
    } = result.current;

    beginRecordRestore(120);
    expect(getPhase()).toBe('restoring-record');
    expect(refs.resumeTimeRef.current).toBe(120);

    beginEpisodeSwitch();
    expect(getPhase()).toBe('switching-episode');

    beginSourceSwitch('user', 'site-b', 'vid-2');
    expect(getPhase()).toBe('switching-source');
    expect(refs.sourceChangeOwnerRef.current).toEqual({
      by: 'user',
      source: 'site-b',
      id: 'vid-2',
    });

    finishSourceSwitch();
    expect(getPhase()).toBe('switching-episode');

    finishEpisodeSwitch();
    expect(getPhase()).toBe('restoring-record');

    finishRecordRestore();
    expect(getPhase()).toBe('idle');
    expect(refs.resumeTimeRef.current).toBeNull();
  });
});
