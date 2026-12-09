import { act, renderHook } from '@testing-library/react';

import { useEpisodeDanmuSync } from './useEpisodeDanmuSync';
import type { DanmakuItemLike } from '../utils/danmakuRuntime';
import { createPlaySessionTransitions } from '../utils/playSession';

function createDeferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function createParams(
  loadExternalDanmu: () => Promise<DanmakuItemLike[]>,
  enabled = true,
) {
  const plugin = {
    config: jest.fn(),
    load: jest.fn(),
    show: jest.fn(),
  };
  const art = {
    notice: { show: '' },
    plugins: { artplayerPluginDanmuku: plugin },
  };
  const params = {
    detail: {
      id: 'id',
      title: 'title',
      poster: '',
      episodes: ['episode-1', 'episode-2'],
      episodes_titles: [],
      source: 'source',
      source_name: 'source',
      year: '2025',
    },
    currentEpisodeIndex: 0,
    updateVideoUrl: jest.fn(),
    // 通过纯函数构造会话状态迁移方法，替代逐个注入裸 ref
    transitions: createPlaySessionTransitions({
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
    }),
    lastDanmuLoadKeyRef: { current: '' },
    danmuLoadingRef: { current: false },
    artPlayerRef: { current: art },
    danmuPluginStateRef: { current: null },
    externalDanmuEnabledRef: { current: enabled },
    loadExternalDanmu,
  } as Parameters<typeof useEpisodeDanmuSync>[0];

  return { params, plugin };
}

describe('useEpisodeDanmuSync', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  test('does not render danmaku returned for a previous episode', async () => {
    const oldRequest = createDeferred<DanmakuItemLike[]>();
    const currentRequest = createDeferred<DanmakuItemLike[]>();
    const loadExternalDanmu = jest
      .fn()
      .mockReturnValueOnce(oldRequest.promise)
      .mockReturnValueOnce(currentRequest.promise);
    const { params, plugin } = createParams(loadExternalDanmu);

    const { rerender } = renderHook(
      ({ episodeIndex }) =>
        useEpisodeDanmuSync({
          ...params,
          currentEpisodeIndex: episodeIndex,
        }),
      { initialProps: { episodeIndex: 0 } },
    );

    act(() => {
      jest.advanceTimersByTime(800);
    });
    expect(loadExternalDanmu).toHaveBeenCalledTimes(1);

    rerender({ episodeIndex: 1 });
    act(() => {
      jest.advanceTimersByTime(800);
    });
    expect(loadExternalDanmu).toHaveBeenCalledTimes(2);

    await act(async () => {
      oldRequest.resolve([{ text: 'old episode' }]);
      await oldRequest.promise;
    });
    expect(plugin.config).not.toHaveBeenCalledWith({
      danmuku: [{ text: 'old episode' }],
    });

    await act(async () => {
      currentRequest.resolve([{ text: 'current episode' }]);
      await currentRequest.promise;
    });
    expect(plugin.config).toHaveBeenCalledWith({
      danmuku: [{ text: 'current episode' }],
    });
  });

  test('does not schedule a danmaku reload when it is disabled', () => {
    const loadExternalDanmu = jest.fn().mockResolvedValue([]);
    const { params, plugin } = createParams(loadExternalDanmu, false);

    renderHook(() => useEpisodeDanmuSync(params));

    expect(params.updateVideoUrl).toHaveBeenCalledTimes(1);
    expect(params.transitions.episodeSwitchTimer.get()).toBeNull();
    act(() => {
      jest.advanceTimersByTime(800);
    });

    expect(loadExternalDanmu).not.toHaveBeenCalled();
    expect(plugin.config).not.toHaveBeenCalled();
    expect(plugin.load).not.toHaveBeenCalled();
    expect(plugin.show).not.toHaveBeenCalled();
  });

  test('does not render an episode result after danmaku is disabled', async () => {
    const pendingDanmaku = createDeferred<DanmakuItemLike[]>();
    const loadExternalDanmu = jest.fn(() => pendingDanmaku.promise);
    const { params, plugin } = createParams(loadExternalDanmu);

    renderHook(() => useEpisodeDanmuSync(params));
    act(() => {
      jest.advanceTimersByTime(800);
    });
    expect(loadExternalDanmu).toHaveBeenCalledTimes(1);

    plugin.config.mockClear();
    plugin.load.mockClear();
    plugin.show.mockClear();
    params.externalDanmuEnabledRef.current = false;

    await act(async () => {
      pendingDanmaku.resolve([{ text: 'late episode' }]);
      await pendingDanmaku.promise;
    });

    expect(plugin.config).not.toHaveBeenCalled();
    expect(plugin.load).not.toHaveBeenCalled();
    expect(plugin.show).not.toHaveBeenCalled();
  });

  test.each([100, 850])(
    'keeps the pending episode render when metadata changes after %i ms',
    async (delay) => {
      const pending = createDeferred<DanmakuItemLike[]>();
      const loadExternalDanmu = jest.fn(() => pending.promise);
      const { params, plugin } = createParams(loadExternalDanmu);
      const { rerender } = renderHook(
        ({ detail }) => useEpisodeDanmuSync({ ...params, detail }),
        { initialProps: { detail: params.detail! } },
      );
      act(() => jest.advanceTimersByTime(delay));
      rerender({ detail: { ...params.detail!, desc: '后台补全简介' } });
      act(() => jest.advanceTimersByTime(800));
      await act(async () => pending.resolve([{ text: '本集' }]));
      expect(loadExternalDanmu).toHaveBeenCalledTimes(1);
      expect(plugin.config).toHaveBeenCalledWith({
        danmuku: [{ text: '本集' }],
      });
    },
  );

  test('skips danmaku reset and reload when detail metadata updates without changing playback media', () => {
    const loadExternalDanmu = jest.fn().mockResolvedValue([]);
    const { params, plugin } = createParams(loadExternalDanmu);

    const { rerender } = renderHook(
      ({ detail }) =>
        useEpisodeDanmuSync({
          ...params,
          detail,
        }),
      { initialProps: { detail: params.detail } },
    );

    act(() => {
      jest.advanceTimersByTime(800);
    });
    expect(loadExternalDanmu).toHaveBeenCalledTimes(1);
    plugin.config.mockClear();
    (params.updateVideoUrl as jest.Mock).mockClear();

    // 模拟后台补全 douban_id/desc 产生的新 detail 引用，当前集地址未变
    if (!params.detail) {
      throw new Error('expected detail to be defined');
    }
    rerender({
      detail: {
        ...params.detail,
        douban_id: 987654,
        desc: '后台补全简介',
      },
    });

    act(() => {
      jest.advanceTimersByTime(800);
    });

    expect(plugin.config).not.toHaveBeenCalled();
    expect(loadExternalDanmu).toHaveBeenCalledTimes(1);
    expect(params.updateVideoUrl).not.toHaveBeenCalled();
  });
});
