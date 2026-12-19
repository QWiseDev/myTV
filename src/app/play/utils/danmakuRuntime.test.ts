import { waitFor } from '@testing-library/react';

import {
  type ArtPlayerLike,
  clearDanmakuDisplay,
  createDanmakuRequest,
  DanmakuLoadManager,
  recoverStoppedDanmaku,
  renderDanmakuList,
  resetDanmakuDisplaySettings,
  resetDanmakuTimeline,
  showDanmakuLoadNotice,
} from './danmakuRuntime';
import { getDanmuCacheItem, setDanmuCacheItem } from './danmuCache';

jest.mock('./danmuCache', () => ({
  DANMU_CACHE_DURATION_SECONDS: 1800,
  DANMU_EMPTY_CACHE_DURATION_SECONDS: 120,
  getDanmuCacheItem: jest.fn(),
  setDanmuCacheItem: jest.fn(),
}));

function createPlayback(duration: number) {
  const events = new EventTarget();
  const config = jest.fn();
  const load = jest.fn();
  const art = {
    currentTime: 0,
    duration,
    on: (name: string, listener: () => void) =>
      events.addEventListener(name, listener),
    off: (name: string, listener: () => void) =>
      events.removeEventListener(name, listener),
    plugins: { artplayerPluginDanmuku: { config, load } },
  } satisfies ArtPlayerLike;
  return {
    art,
    config,
    load,
    emit: (event: string) => events.dispatchEvent(new Event(event)),
  };
}

const segmentInput = {
  enabled: true,
  videoTitle: '分片剧',
  episodeIndex: 0,
  episodeOffset: 0,
  reducedDensity: true,
};
const initialSegments = {
  danmu: [{ text: '首段', time: 25, color: '#FF0000' }],
  metadata: {
    episodeId: '321',
    videoDuration: 240,
    partial: true,
    segments: [0, 60, 120, 180].map((start) => ({ start, end: start + 60 })),
    loadedSegments: [0, 60],
  },
};

describe('danmakuRuntime', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(global, 'fetch', {
      configurable: true,
      value: jest.fn(),
    });
  });

  test('builds a stable request key from current episode and offset', () => {
    const request = createDanmakuRequest({
      enabled: true,
      videoTitle: '测试剧',
      videoYear: '2024',
      videoDoubanId: 123,
      episodeIndex: 1,
      episodeOffset: -1,
      source: 'source-a',
    });

    expect(request?.key).toBe('v3:测试剧_2024_123_1');
    expect(request?.params.toString()).toBe(
      'douban_id=123&title=%E6%B5%8B%E8%AF%95%E5%89%A7&year=2024&episode=1',
    );
  });

  test('ignores m3u8 videoUrl in cache key while keeping episode metadata and allowRemoteCache', () => {
    const reqSourceA = createDanmakuRequest({
      enabled: true,
      videoTitle: '综艺A',
      videoYear: '2026',
      videoDoubanId: 999,
      videoUrl: 'https://cdn-a.example/play.m3u8',
      episodeIndex: 2,
      episodeOffset: 0,
      episodeTitle: '第20261022期沉浸版',
      variantEpisode: 1,
      allowRemoteCache: false,
    });
    const reqSourceB = createDanmakuRequest({
      enabled: true,
      videoTitle: '综艺A',
      videoYear: '2026',
      videoDoubanId: 999,
      videoUrl: 'https://cdn-b.example/other.m3u8',
      episodeIndex: 2,
      episodeOffset: 0,
      episodeTitle: '第20261022期沉浸版',
      variantEpisode: 1,
    });
    const reqDifferentVariant = createDanmakuRequest({
      enabled: true,
      videoTitle: '综艺A',
      videoYear: '2026',
      videoDoubanId: 999,
      videoUrl: 'https://cdn-b.example/other.m3u8',
      episodeIndex: 2,
      episodeOffset: 0,
      episodeTitle: '第20261022期加更',
      variantEpisode: 1,
    });
    const reqPlatform = createDanmakuRequest({
      enabled: true,
      videoTitle: '综艺A',
      videoUrl: 'https://v.qq.com/x/cover/abc.html',
      episodeIndex: 0,
      episodeOffset: 0,
    });

    expect(reqSourceA?.key).toBe(reqSourceB?.key);
    expect(reqSourceA?.params.get('video_url')).toBeNull();
    expect(reqSourceA?.allowRemoteCache).toBe(false);
    expect(reqSourceB?.allowRemoteCache).toBe(true);
    expect(reqSourceA?.key).not.toBe(reqDifferentVariant?.key);
    expect(reqPlatform?.params.get('video_url')).toBe(
      'https://v.qq.com/x/cover/abc.html',
    );
  });

  test('does not create a request when external danmaku is disabled', () => {
    const request = createDanmakuRequest({
      enabled: false,
      videoTitle: '测试剧',
      videoYear: '2024',
      videoDoubanId: 123,
      episodeIndex: 0,
      episodeOffset: 0,
    });

    expect(request).toBeNull();
  });

  test('加更版缺期时发送明确期号并跳过旧版弹幕缓存', () => {
    const request = createDanmakuRequest({
      enabled: true,
      videoTitle: '后会友期',
      videoYear: '2026',
      videoDoubanId: 37100984,
      episodeIndex: 49,
      episodeOffset: 0,
      episodeTitle: '加更版第9期',
      variantEpisode: 8,
    });
    expect(request?.params.get('episode')).toBe('50');
    expect(request?.params.get('variant_episode')).toBe('9');
    expect(request?.key).toContain('加更版第9期_issue:9');
  });

  test('returns fresh cached danmaku without fetching', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue({
      data: [{ text: 'cached', time: 1 }],
      timestamp: 9000,
    });

    const manager = new DanmakuLoadManager(() => 10000);
    const danmaku = await manager.load({
      enabled: true,
      videoTitle: '测试剧',
      videoYear: '2024',
      videoDoubanId: 123,
      episodeIndex: 0,
      episodeOffset: 0,
    });

    expect(danmaku).toEqual([{ text: 'cached', time: 1 }]);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('returns cached empty danmaku within the short empty TTL without fetching', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue({
      data: [],
      timestamp: 10000 - 119 * 1000, // 距今 119 秒，仍在 2 分钟空结果 TTL 内
    });

    const manager = new DanmakuLoadManager(() => 10000);
    const danmaku = await manager.load({
      enabled: true,
      videoTitle: '测试剧',
      videoYear: '2024',
      videoDoubanId: 123,
      episodeIndex: 0,
      episodeOffset: 0,
    });

    expect(danmaku).toEqual([]);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('拆分集跳过旧空缓存，首次空响应时自动重试一次', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue({
      data: [],
      timestamp: 9999,
    });
    const fresh = [{ text: '下集弹幕', time: 1 }];
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ danmu: [] }) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ danmu: fresh }),
      });
    const manager = new DanmakuLoadManager(() => 10000);
    const input = {
      enabled: true,
      videoTitle: '后会友期',
      episodeTitle: '第10期下',
      episodeIndex: 48,
      episodeOffset: 0,
    };
    await expect(manager.load(input)).resolves.toEqual(fresh);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(setDanmuCacheItem).toHaveBeenCalledTimes(1);
    expect(setDanmuCacheItem).toHaveBeenCalledWith(expect.any(String), fresh);
  });

  test.each([
    [4000, 2],
    [20000, 1],
  ])(
    '拆分集首次空响应耗时 %i ms 时共请求 %i 次，连续为空也不缓存',
    async (duration, calls) => {
      (getDanmuCacheItem as jest.Mock).mockResolvedValue(null);
      let now = 0;
      (global.fetch as jest.Mock).mockImplementation(async () => {
        now += duration;
        return { ok: true, json: async () => ({ danmu: [] }) };
      });
      const manager = new DanmakuLoadManager(() => now);
      const data = await manager.load({
        enabled: true,
        videoTitle: '后会友期',
        episodeTitle: '第10期上',
        episodeIndex: 47,
        episodeOffset: 0,
      });
      expect(data).toEqual([]);
      expect(global.fetch).toHaveBeenCalledTimes(calls);
      expect(setDanmuCacheItem).not.toHaveBeenCalled();
    },
  );

  test('refetches when cached empty danmaku exceeds the short empty TTL', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue({
      data: [],
      timestamp: 10000 - 121 * 1000, // 距今 121 秒，已超过 2 分钟空结果 TTL
    });
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ danmu: [{ text: 'fresh', time: 2 }] }),
    });

    const manager = new DanmakuLoadManager(() => 10000);
    const danmaku = await manager.load({
      enabled: true,
      videoTitle: '测试剧',
      videoYear: '2024',
      videoDoubanId: 123,
      episodeIndex: 0,
      episodeOffset: 0,
    });

    expect(danmaku).toEqual([{ text: 'fresh', time: 2 }]);
    expect(global.fetch).toHaveBeenCalled();
  });

  test('dedupes repeated loads for the same active request', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue(null);
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ danmu: [{ text: 'fresh', time: 2 }] }),
    });

    const manager = new DanmakuLoadManager(() => 10000);
    const input = {
      enabled: true,
      videoTitle: '测试剧',
      videoYear: '2024',
      videoDoubanId: 123,
      episodeIndex: 0,
      episodeOffset: 0,
    };

    const [first, second] = await Promise.all([
      manager.load(input),
      manager.load(input),
    ]);

    expect(first).toEqual([{ text: 'fresh', time: 2 }]);
    expect(second).toEqual([{ text: 'fresh', time: 2 }]);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(setDanmuCacheItem).toHaveBeenCalledWith('v3:测试剧_2024_123_1', [
      { text: 'fresh', time: 2 },
    ]);
  });

  test('passes an abort signal to external danmaku fetches', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue(null);
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ danmu: [] }),
    });

    const manager = new DanmakuLoadManager(() => 10000);
    await manager.load({
      enabled: true,
      videoTitle: '测试剧',
      videoYear: '2024',
      videoDoubanId: 123,
      episodeIndex: 0,
      episodeOffset: 0,
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/danmu-external?douban_id=123&title=%E6%B5%8B%E8%AF%95%E5%89%A7&year=2024&episode=1&segmentflag=true',
      { signal: expect.any(AbortSignal) },
    );
  });

  test('按校准后的时间追加分片，保留颜色且不清空已渲染弹幕', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue(null);
    const fetchMock = global.fetch as jest.Mock;
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => initialSegments })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          danmu: [{ text: '第三段', time: 178, color: '#FF6699', mode: 1 }],
          metadata: { partial: true, loadedSegments: [120] },
        }),
      });
    const manager = new DanmakuLoadManager();
    const { art, config, load, emit } = createPlayback(249.6);
    await manager.load(segmentInput);
    expect(manager.watchPlayback(art, () => true)).toEqual([
      { text: '首段', time: 26, color: '#FF0000' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('limit=5000&segmentflag=true');

    art.currentTime = 62.39;
    emit('video:timeupdate');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    art.currentTime = 62.5;
    emit('video:timeupdate');
    emit('video:timeupdate');
    emit('video:timeupdate');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(
      '/api/danmu-external?episode_id=321&limit=5000&segment_start=120',
    );
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(config).not.toHaveBeenCalled();
    const [third] = load.mock.calls[0][0];
    expect(third).toMatchObject({ text: '第三段', color: '#FF6699', mode: 1 });
    expect(third.time).toBeCloseTo(185.12);
    expect(art.currentTime).toBe(62.5);
    expect(setDanmuCacheItem).not.toHaveBeenCalled();
    await expect(manager.load(segmentInput)).resolves.toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    manager.reset();
  });

  test('分片和整集回退共用设备预算，拖回已取分片时复用原队列', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue(null);
    const makeItems = (start: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        text: `${start} 秒弹幕 ${index}`,
        time: start + index / count,
      }));
    const firstTwo = [...makeItems(5, 1600), ...makeItems(65, 1600)];
    const third = makeItems(125, 1600);
    const fourth = makeItems(185, 1600);
    const fetchMock = global.fetch as jest.Mock;
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...initialSegments, danmu: firstTwo }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          danmu: third,
          metadata: { partial: true, loadedSegments: [120] },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          danmu: [...firstTwo, ...third, ...fourth],
          metadata: { videoDuration: 240 },
        }),
      });
    const manager = new DanmakuLoadManager();
    const { art, config, load, emit } = createPlayback(240);
    await manager.load(segmentInput);
    expect(manager.watchPlayback(art, () => true)).toHaveLength(2500);

    art.currentTime = 61;
    emit('video:timeupdate');
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    expect(load.mock.calls[0][0]).toHaveLength(1250);

    art.currentTime = 195;
    emit('video:seeked');
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[2][0]).toContain('segment_start=180');
    expect(load.mock.calls[1][0]).toHaveLength(1250);
    expect(load.mock.calls[1][0][0]).toEqual(fourth[0]);
    expect(config).not.toHaveBeenCalled();
    await expect(manager.load(segmentInput)).resolves.toHaveLength(5000);

    art.currentTime = 40;
    emit('video:seeked');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(load).toHaveBeenCalledTimes(2);
    manager.reset();
  });

  test('切集会中止在途分片并忽略随后到达的旧响应', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue(null);
    const fetchMock = global.fetch as jest.Mock;
    let finish!: (value: unknown) => void;
    const segment = new Promise((resolve) => {
      finish = resolve;
    });
    const nextEpisode = [{ text: '新一集', time: 4 }];
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => initialSegments })
      .mockReturnValueOnce(segment)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ danmu: nextEpisode }),
      });
    const manager = new DanmakuLoadManager();
    const { art, config, load, emit } = createPlayback(240);
    await manager.load(segmentInput);
    manager.watchPlayback(art, () => true);
    art.currentTime = 121;
    emit('video:seeked');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const signal = fetchMock.mock.calls[1][1].signal as AbortSignal;

    await expect(
      manager.load({ ...segmentInput, episodeIndex: 1 }),
    ).resolves.toEqual(nextEpisode);
    expect(signal.aborted).toBe(true);
    const readOldBody = jest.fn(async () => ({
      danmu: [{ text: '旧集续载', time: 122 }],
      metadata: { partial: true, loadedSegments: [120] },
    }));
    finish({ ok: true, json: readOldBody });
    await waitFor(() => expect(readOldBody).toHaveBeenCalled());
    await Promise.resolve();
    emit('video:timeupdate');
    expect(config).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test('时长载入后仅校准小幅差异，整集缓存保留源时间', async () => {
    const items = [{ text: '中段', time: 100 }];
    (getDanmuCacheItem as jest.Mock).mockResolvedValue({
      data: items,
      timestamp: 9000,
      videoDuration: 200,
    });
    const manager = new DanmakuLoadManager(() => 10000);
    const { art, config, emit } = createPlayback(0);
    await manager.load(segmentInput);
    expect(manager.watchPlayback(art, () => true)).toEqual(items);

    art.duration = 206;
    emit('video:durationchange');
    expect(config).toHaveBeenCalledWith({
      danmuku: [{ text: '中段', time: 103 }],
    });
    art.currentTime = 70;
    art.duration = 300;
    emit('video:durationchange');
    emit('video:timeupdate');
    expect(config).toHaveBeenCalledTimes(1);
    emit('video:seeked');
    await waitFor(() =>
      expect(config).toHaveBeenLastCalledWith({ danmuku: items }),
    );
    expect(items[0].time).toBe(100);
    expect(global.fetch).not.toHaveBeenCalled();
    manager.reset();
  });

  test('aborts the previous request when a new request key starts', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue(null);
    const pendingResponses: Array<{
      resolve: (response: Response) => void;
      signal?: AbortSignal;
    }> = [];
    (global.fetch as jest.Mock).mockImplementation(
      (_url: string, options?: { signal?: AbortSignal }) =>
        new Promise<Response>((resolve) => {
          pendingResponses.push({ resolve, signal: options?.signal });
        }),
    );

    const manager = new DanmakuLoadManager(() => 10000);
    const firstResult = manager
      .load({
        enabled: true,
        videoTitle: '测试剧',
        episodeIndex: 0,
        episodeOffset: 0,
      })
      .catch((error) => error);
    await waitFor(() => {
      expect(pendingResponses).toHaveLength(1);
    });

    const secondResult = manager.load({
      enabled: true,
      videoTitle: '测试剧',
      episodeIndex: 1,
      episodeOffset: 0,
    });
    await waitFor(() => {
      expect(pendingResponses).toHaveLength(2);
    });

    expect(pendingResponses[0].signal?.aborted).toBe(true);
    pendingResponses[0].resolve({
      ok: true,
      json: async () => ({ danmu: [{ text: 'old' }] }),
    } as Response);
    pendingResponses[1].resolve({
      ok: true,
      json: async () => ({ danmu: [{ text: 'current' }] }),
    } as Response);

    await expect(firstResult).resolves.toMatchObject({ name: 'AbortError' });
    await expect(secondResult).resolves.toEqual([{ text: 'current' }]);
  });

  test('reports a genuine load timeout separately from cancellation', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue(null);
    (global.fetch as jest.Mock).mockImplementation(
      (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () =>
            reject(new DOMException('', 'AbortError')),
          );
        }),
    );
    const manager = new DanmakuLoadManager(Date.now, 10);
    await expect(
      manager.load({
        enabled: true,
        videoTitle: '测试剧',
        episodeIndex: 0,
        episodeOffset: 0,
      }),
    ).rejects.toThrow('弹幕加载超时');
  });

  test('replaces the plugin queue across rapid episode changes, reloads and empty results', async () => {
    let queue: string[] = [];
    let configured: { text: string }[] = [];
    let releaseFirst!: () => void;
    const delayed = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    const plugin = {
      config: ({ danmuku }: { danmuku: { text: string }[] }) => {
        configured = danmuku;
      },
      reset: () => {},
      async load(items?: { text: string }[]) {
        const incoming = items ?? configured;
        if (items === undefined) queue = [];
        if (++calls === 1) await delayed;
        for (const item of incoming) {
          await Promise.resolve();
          queue.push(item.text);
        }
      },
    };
    const art = { plugins: { artplayerPluginDanmuku: plugin } } as Parameters<
      typeof renderDanmakuList
    >[0];
    renderDanmakuList(art, [{ text: 'A' }]);
    renderDanmakuList(art, [{ text: '旧分片' }], { append: true });
    clearDanmakuDisplay(art);
    renderDanmakuList(art, [{ text: 'B' }]);
    renderDanmakuList(art, [{ text: 'C' }]);
    renderDanmakuList(art, [{ text: '新分片' }], { append: true });
    releaseFirst();
    await waitFor(() => expect(queue).toEqual(['C', '新分片']));
    renderDanmakuList(art, [{ text: 'C' }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(queue).toEqual(['C']);
    renderDanmakuList(art, []);
    await waitFor(() => expect(queue).toEqual([]));
    renderDanmakuList(art, [{ text: 'D' }]);
    await waitFor(() => expect(queue).toEqual(['D']));
    clearDanmakuDisplay(art);
    await waitFor(() => expect(queue).toEqual([]));
  });

  test('reset aborts the active request', async () => {
    (getDanmuCacheItem as jest.Mock).mockResolvedValue(null);
    let resolveResponse: (response: Response) => void = () => undefined;
    let requestSignal: AbortSignal | undefined;
    (global.fetch as jest.Mock).mockImplementation(
      (_url: string, options?: { signal?: AbortSignal }) =>
        new Promise<Response>((resolve) => {
          requestSignal = options?.signal;
          resolveResponse = resolve;
        }),
    );

    const manager = new DanmakuLoadManager(() => 10000);
    const result = manager
      .load({
        enabled: true,
        videoTitle: '测试剧',
        episodeIndex: 0,
        episodeOffset: 0,
      })
      .catch((error) => error);
    await waitFor(() => {
      expect(requestSignal).toBeDefined();
    });

    manager.reset();
    expect(requestSignal?.aborted).toBe(true);

    resolveResponse({
      ok: true,
      json: async () => ({ danmu: [] }),
    } as Response);
    await expect(result).resolves.toMatchObject({ name: 'AbortError' });
  });

  test('clears and hides the plugin through one runtime path', () => {
    const config = jest.fn();
    const load = jest.fn();
    const hide = jest.fn();
    const art = {
      plugins: {
        artplayerPluginDanmuku: {
          config,
          load,
          hide,
        },
      },
    };

    clearDanmakuDisplay(art, { hide: true });

    expect(config).toHaveBeenCalledWith({ danmuku: [] });
    expect(load).toHaveBeenCalledWith();
    expect(hide).toHaveBeenCalledTimes(1);
  });

  test('renders danmaku and preserves an explicitly hidden plugin', () => {
    const config = jest.fn();
    const load = jest.fn();
    const show = jest.fn();
    const art = {
      notice: { show: '' },
      plugins: {
        artplayerPluginDanmuku: {
          isHide: true,
          config,
          load,
          show,
        },
      },
    };

    renderDanmakuList(art, [{ text: 'hello', time: 3 }], {
      preserveHidden: true,
      showNotice: true,
    });

    expect(config).toHaveBeenCalledWith({
      danmuku: [{ text: 'hello', time: 3 }],
    });
    expect(load).toHaveBeenCalledWith();
    expect(show).not.toHaveBeenCalled();
    expect(art.notice.show).toBe('已加载 1 条弹幕');
  });

  test('resets visible danmaku timeline after seek', () => {
    const reset = jest.fn();
    const emit = jest.fn();
    const art = {
      playing: true,
      emit,
      plugins: {
        artplayerPluginDanmuku: {
          isHide: false,
          reset,
        },
      },
    };

    resetDanmakuTimeline(art);

    expect(reset).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('video:playing');
  });

  test('skips re-emitting video:playing when plugin is already running', () => {
    const reset = jest.fn();
    const emit = jest.fn();
    const art = {
      playing: true,
      emit,
      plugins: {
        artplayerPluginDanmuku: {
          isHide: false,
          isStop: false,
          reset,
        },
      },
    };

    resetDanmakuTimeline(art);

    expect(reset).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
  });

  test('does not reset hidden danmaku', () => {
    const reset = jest.fn();
    const emit = jest.fn();
    const art = {
      playing: true,
      emit,
      plugins: {
        artplayerPluginDanmuku: {
          isHide: true,
          reset,
        },
      },
    };

    resetDanmakuTimeline(art);

    expect(reset).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  test('recovers a stopped plugin only while video is playing', () => {
    const emit = jest.fn();
    const art = {
      playing: true,
      emit,
      plugins: {
        artplayerPluginDanmuku: {
          isHide: false,
          isStop: true,
        },
      },
    };

    const recoveredAt = recoverStoppedDanmaku(art, 2000, 0);

    expect(recoveredAt).toBe(2000);
    expect(emit).toHaveBeenCalledWith('video:playing');
  });

  test('throttles repeated recovery attempts', () => {
    const emit = jest.fn();
    const art = {
      playing: true,
      emit,
      plugins: {
        artplayerPluginDanmuku: {
          isHide: false,
          isStop: true,
        },
      },
    };

    const recoveredAt = recoverStoppedDanmaku(art, 2500, 2000);

    expect(recoveredAt).toBe(2000);
    expect(emit).not.toHaveBeenCalled();
  });

  test('appends visibility hint to load notice when scrolling mode is blocked or opacity is 0', () => {
    const art = {
      notice: { show: '' },
      plugins: {
        artplayerPluginDanmuku: {
          option: { modes: [1, 2], opacity: 0.5 },
        },
      },
    };

    showDanmakuLoadNotice(art, 10000);
    expect(art.notice.show).toBe('已加载 10000 条弹幕（滚动弹幕已屏蔽）');

    art.plugins.artplayerPluginDanmuku.option = {
      modes: [0, 1, 2],
      opacity: 0,
    };
    showDanmakuLoadNotice(art, 50);
    expect(art.notice.show).toBe('已加载 50 条弹幕（不透明度为 0%）');

    art.plugins.artplayerPluginDanmuku.option = {
      modes: [0, 1, 2],
      opacity: 0.5,
    };
    showDanmakuLoadNotice(art, 50);
    expect(art.notice.show).toBe('已加载 50 条弹幕');
  });

  test('resetDanmakuDisplaySettings resets storage, plugin config, mount UI, and player dataset', () => {
    localStorage.setItem('danmaku_modes', '[1,2]');
    localStorage.setItem('danmaku_opacity', '0');

    const playerEl = document.createElement('div');
    playerEl.dataset.danmukuMode0 = 'false';
    const mountTarget = document.createElement('div');
    const config = jest.fn();
    const mount = jest.fn();
    const emit = jest.fn();
    const art = {
      playing: true,
      emit,
      template: { $player: playerEl },
      plugins: {
        artplayerPluginDanmuku: {
          isStop: true,
          option: { mount: mountTarget },
          config,
          mount,
        },
      },
    };

    resetDanmakuDisplaySettings(art);

    expect(localStorage.getItem('danmaku_modes')).toBeNull();
    expect(localStorage.getItem('danmaku_opacity')).toBeNull();
    expect(config).toHaveBeenCalledWith(
      expect.objectContaining({
        modes: [0, 1, 2],
        opacity: 0.5,
        visible: true,
      }),
    );
    expect(mount).toHaveBeenCalledWith(mountTarget);
    expect(playerEl.dataset.danmukuMode0).toBe('true');
    expect(playerEl.dataset.danmukuVisible).toBe('true');
    expect(emit).toHaveBeenCalledWith('video:playing');
  });
});
