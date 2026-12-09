import { act, renderHook } from '@testing-library/react';

import { useEpisodeControls } from './useEpisodeControls';
import type { ArtPlayerLike } from '../utils/danmakuRuntime';
import {
  createPlaySessionTransitions,
  type PlaySessionStateRefs,
} from '../utils/playSession';

// 构造会话状态 ref 与对应的状态迁移方法，测试仍可直接断言 ref
function createSession() {
  const refs: PlaySessionStateRefs = {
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
  return { refs, transitions: createPlaySessionTransitions(refs) };
}

function createDetail() {
  return {
    id: 'id',
    title: 'title',
    poster: '',
    episodes: ['episode-1', 'episode-2'],
    episodes_titles: [],
    source: 'source',
    source_name: 'Source',
    year: '2024',
  };
}

describe('useEpisodeControls', () => {
  test('saves progress before switching to next episode while playing', () => {
    const saveCurrentPlayProgress = jest.fn();
    const setCurrentEpisodeIndex = jest.fn();
    const { refs, transitions } = createSession();

    const { result } = renderHook(() =>
      useEpisodeControls({
        totalEpisodes: 2,
        artPlayerRef: {
          current: { paused: false } as ArtPlayerLike,
        },
        saveCurrentPlayProgress,
        setCurrentEpisodeIndex,
        detailRef: { current: createDetail() },
        currentEpisodeIndexRef: { current: 0 },
        transitions,
      }),
    );

    act(() => {
      result.current.handleNextEpisode();
    });

    expect(saveCurrentPlayProgress).toHaveBeenCalledTimes(1);
    expect(refs.isSkipControllerTriggeredRef.current).toBe(true);
    expect(setCurrentEpisodeIndex).toHaveBeenCalledWith(1);
  });

  test('clamps keyboard volume shortcuts within [0, 1]', () => {
    const player = {
      paused: false,
      volume: 0.95,
      notice: { show: '' },
    } as ArtPlayerLike;

    renderHook(() =>
      useEpisodeControls({
        totalEpisodes: 2,
        artPlayerRef: { current: player },
        saveCurrentPlayProgress: jest.fn(),
        setCurrentEpisodeIndex: jest.fn(),
        detailRef: { current: createDetail() },
        currentEpisodeIndexRef: { current: 0 },
        transitions: createSession().transitions,
      }),
    );

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    });
    expect(player.volume).toBe(1);

    player.volume = 0.04;
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown' }),
      );
    });
    expect(player.volume).toBe(0);
  });
});
