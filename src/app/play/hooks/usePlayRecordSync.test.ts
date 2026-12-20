import { renderHook } from '@testing-library/react';

import type { PlayRecord } from '@/lib/types';

import {
  shouldRestorePlayRecordTime,
  usePlayRecordSync,
} from './usePlayRecordSync';
import type { ArtPlayerLike } from '../utils/danmakuRuntime';
import { createPlaySessionTransitions } from '../utils/playSession';

describe('shouldRestorePlayRecordTime', () => {
  test('restores same episode progress during initial episode bootstrap', () => {
    expect(
      shouldRestorePlayRecordTime({
        targetTime: 120,
        isRestoringFromRecord: false,
        isEpisodeChanging: true,
        isSourceChanging: false,
        isSameEpisodeRecord: true,
      }),
    ).toBe(true);
  });

  test('keeps explicit record restoration behavior while source is switching', () => {
    expect(
      shouldRestorePlayRecordTime({
        targetTime: 120,
        isRestoringFromRecord: true,
        isEpisodeChanging: false,
        isSourceChanging: true,
        isSameEpisodeRecord: true,
      }),
    ).toBe(true);
  });

  test('does not restore same-episode progress during normal source switching', () => {
    expect(
      shouldRestorePlayRecordTime({
        targetTime: 120,
        isRestoringFromRecord: false,
        isEpisodeChanging: false,
        isSourceChanging: true,
        isSameEpisodeRecord: true,
      }),
    ).toBe(false);
  });

  test('ignores empty or invalid progress', () => {
    expect(
      shouldRestorePlayRecordTime({
        targetTime: 0,
        isRestoringFromRecord: true,
        isEpisodeChanging: false,
        isSourceChanging: false,
        isSameEpisodeRecord: true,
      }),
    ).toBe(false);
  });
});

describe('usePlayRecordSync cross-episode restoration', () => {
  test('preserves resumeTimeRef and avoids seeking the old episode when restoring a different episode', () => {
    const videoEl = document.createElement('video');
    Object.defineProperty(videoEl, 'readyState', {
      configurable: true,
      value: 4,
    });
    const player = {
      currentTime: 5,
      duration: 2400,
      video: videoEl,
      $video: videoEl,
    } as unknown as ArtPlayerLike;
    const setCurrentEpisodeIndex = jest.fn();
    const resumeTimeRef = { current: null as number | null };
    const isRestoringFromRecordRef = { current: false };
    const isEpisodeChangingRef = { current: false };
    const isSourceChangingRef = { current: false };
    // 与 Hook 共享同一组 ref，断言仍可直接读取 ref
    const transitions = createPlaySessionTransitions({
      resumeTimeRef,
      isRestoringFromRecordRef,
      isSourceChangingRef,
      sourceChangeOwnerRef: { current: null },
      isEpisodeChangingRef,
      isSkipControllerTriggeredRef: { current: false },
      videoEndedHandledRef: { current: false },
      switchPromiseRef: { current: null },
      danmuOperationTimeoutRef: { current: null },
      episodeSwitchTimeoutRef: { current: null },
    });
    const record: PlayRecord = {
      title: '测试剧集',
      source_name: '测试源',
      cover: '',
      year: '2026',
      index: 5,
      total_episodes: 10,
      play_time: 900,
      total_time: 2400,
      save_time: Date.now(),
      search_title: '测试剧集',
    };

    renderHook(() =>
      usePlayRecordSync({
        currentSource: 'src-a',
        currentId: 'id-1',
        totalEpisodes: 10,
        playRecords: { 'src-a+id-1': record },
        currentEpisodeIndexRef: { current: 0 },
        isEpisodeChangingRef,
        setCurrentEpisodeIndex,
        playRecordKeyRef: { current: null },
        playRecordAppliedRef: { current: false },
        artPlayerRef: { current: player },
        transitions,
      }),
    );

    expect(setCurrentEpisodeIndex).toHaveBeenCalledWith(4);
    expect(resumeTimeRef.current).toBe(900);
    expect(isRestoringFromRecordRef.current).toBe(true);
    expect(player.currentTime).toBe(5);
  });

  test('marks record sync applied when initial record is empty so first progress save does not seek backwards', () => {
    const videoEl = document.createElement('video');
    Object.defineProperty(videoEl, 'readyState', {
      configurable: true,
      value: 4,
    });
    const player = {
      currentTime: 45,
      duration: 2400,
      video: videoEl,
      $video: videoEl,
    } as unknown as ArtPlayerLike;
    const resumeTimeRef = { current: null as number | null };
    const isRestoringFromRecordRef = { current: false };
    const transitions = createPlaySessionTransitions({
      resumeTimeRef,
      isRestoringFromRecordRef,
      isSourceChangingRef: { current: false },
      sourceChangeOwnerRef: { current: null },
      isEpisodeChangingRef: { current: false },
      isSkipControllerTriggeredRef: { current: false },
      videoEndedHandledRef: { current: false },
      switchPromiseRef: { current: null },
      danmuOperationTimeoutRef: { current: null },
      episodeSwitchTimeoutRef: { current: null },
    });
    const playRecordKeyRef = { current: null as string | null };
    const playRecordAppliedRef = { current: false };

    const { rerender } = renderHook(
      ({ playRecords }) =>
        usePlayRecordSync({
          currentSource: 'src-a',
          currentId: 'id-1',
          totalEpisodes: 10,
          playRecords,
          currentEpisodeIndexRef: { current: 0 },
          isEpisodeChangingRef: { current: false },
          setCurrentEpisodeIndex: jest.fn(),
          playRecordKeyRef,
          playRecordAppliedRef,
          artPlayerRef: { current: player },
          transitions,
        }),
      { initialProps: { playRecords: {} as Record<string, PlayRecord> } },
    );

    expect(playRecordAppliedRef.current).toBe(true);

    // 播放中首次保存进度触发 playRecordsUpdated（例如刚播 15 秒时存的记录）
    rerender({
      playRecords: {
        'src-a+id-1': {
          title: '测试剧集',
          source_name: '测试源',
          cover: '',
          year: '2026',
          index: 1,
          total_episodes: 10,
          play_time: 15,
          total_time: 2400,
          save_time: Date.now(),
          search_title: '测试剧集',
        },
      },
    });

    expect(player.currentTime).toBe(45);
    expect(resumeTimeRef.current).toBeNull();
  });

  test('does not apply a stale record from the target source after switching sources in the same session', () => {
    const videoEl = document.createElement('video');
    Object.defineProperty(videoEl, 'readyState', {
      configurable: true,
      value: 4,
    });
    const player = {
      currentTime: 600,
      duration: 2400,
      video: videoEl,
      $video: videoEl,
    } as unknown as ArtPlayerLike;
    const setCurrentEpisodeIndex = jest.fn();
    const resumeTimeRef = { current: null as number | null };
    const transitions = createPlaySessionTransitions({
      resumeTimeRef,
      isRestoringFromRecordRef: { current: false },
      isSourceChangingRef: { current: false },
      sourceChangeOwnerRef: { current: null },
      isEpisodeChangingRef: { current: false },
      isSkipControllerTriggeredRef: { current: false },
      videoEndedHandledRef: { current: false },
      switchPromiseRef: { current: null },
      danmuOperationTimeoutRef: { current: null },
      episodeSwitchTimeoutRef: { current: null },
    });
    // 此前已在 src-a+id-1 播放过，换源到 src-b+id-2 后新源记录晚于 canplay 返回
    const playRecordKeyRef = { current: 'src-a+id-1' as string | null };
    const playRecordAppliedRef = { current: true };

    renderHook(() =>
      usePlayRecordSync({
        currentSource: 'src-b',
        currentId: 'id-2',
        totalEpisodes: 10,
        playRecords: {
          'src-b+id-2': {
            title: '测试剧集',
            source_name: '源B',
            cover: '',
            year: '2026',
            index: 1,
            total_episodes: 10,
            play_time: 90,
            total_time: 2400,
            save_time: Date.now() - 86_400_000,
            search_title: '测试剧集',
          },
        },
        currentEpisodeIndexRef: { current: 4 },
        isEpisodeChangingRef: { current: false },
        setCurrentEpisodeIndex,
        playRecordKeyRef,
        playRecordAppliedRef,
        artPlayerRef: { current: player },
        transitions,
      }),
    );

    expect(setCurrentEpisodeIndex).not.toHaveBeenCalled();
    expect(player.currentTime).toBe(600);
    expect(resumeTimeRef.current).toBeNull();
  });

  test('clears resumeTimeRef when immediate seek drops video readyState from >=2 to 1', () => {
    const videoEl = document.createElement('video');
    let readyState = 4;
    let currentTimeValue = 3;
    Object.defineProperty(videoEl, 'readyState', {
      configurable: true,
      get: () => readyState,
    });
    Object.defineProperty(videoEl, 'currentTime', {
      configurable: true,
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        // 跳往未缓冲区间时浏览器会同步把 readyState 降为 1 (HAVE_METADATA)
        readyState = 1;
      },
    });
    const player = {
      currentTime: 3,
      duration: 2400,
      video: videoEl,
      $video: videoEl,
    } as unknown as ArtPlayerLike;
    const resumeTimeRef = { current: null as number | null };
    const isRestoringFromRecordRef = { current: false };
    const transitions = createPlaySessionTransitions({
      resumeTimeRef,
      isRestoringFromRecordRef,
      isSourceChangingRef: { current: false },
      sourceChangeOwnerRef: { current: null },
      isEpisodeChangingRef: { current: false },
      isSkipControllerTriggeredRef: { current: false },
      videoEndedHandledRef: { current: false },
      switchPromiseRef: { current: null },
      danmuOperationTimeoutRef: { current: null },
      episodeSwitchTimeoutRef: { current: null },
    });

    renderHook(() =>
      usePlayRecordSync({
        currentSource: 'src-a',
        currentId: 'id-1',
        totalEpisodes: 10,
        playRecords: {
          'src-a+id-1': {
            title: '测试剧集',
            source_name: '测试源',
            cover: '',
            year: '2026',
            index: 1,
            total_episodes: 10,
            play_time: 320,
            total_time: 2400,
            save_time: Date.now(),
            search_title: '测试剧集',
          },
        },
        currentEpisodeIndexRef: { current: 0 },
        isEpisodeChangingRef: { current: false },
        setCurrentEpisodeIndex: jest.fn(),
        playRecordKeyRef: { current: null },
        playRecordAppliedRef: { current: false },
        artPlayerRef: { current: player },
        transitions,
      }),
    );

    expect(currentTimeValue).toBe(320);
    expect(resumeTimeRef.current).toBeNull();
    expect(isRestoringFromRecordRef.current).toBe(false);
  });
});
