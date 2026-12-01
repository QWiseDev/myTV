import type { PlayRecord } from './types';

export {};

type RuntimeWindow = typeof window & {
  RUNTIME_CONFIG?: { STORAGE_TYPE?: string };
};

const record: PlayRecord = {
  title: '剧',
  source_name: '源',
  cover: '',
  year: '2024',
  index: 1,
  total_episodes: 12,
  play_time: 50,
  total_time: 1000,
  save_time: 1000,
  search_title: '',
};

function listen(name: string) {
  const events: unknown[] = [];
  const handler = (event: Event) => events.push((event as CustomEvent).detail);
  window.addEventListener(name, handler as EventListener);
  return events;
}

function jsonResponse(data: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => data,
  } as unknown as Response;
}

describe('calculateRegistrationDays', () => {
  const originalRuntimeConfig = (window as RuntimeWindow).RUNTIME_CONFIG;

  afterEach(() => {
    (window as RuntimeWindow).RUNTIME_CONFIG = originalRuntimeConfig;
    jest.restoreAllMocks();
    jest.resetModules();
  });

  it('按自然日计算注册天数', async () => {
    (window as RuntimeWindow).RUNTIME_CONFIG = { STORAGE_TYPE: 'localstorage' };
    const { calculateRegistrationDays } = await import('./db.client');

    jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-12-01T00:30:00+08:00'));
    const startOfToday = Date.parse('2026-12-01T00:00:00+08:00');

    expect(calculateRegistrationDays(0)).toBe(0);
    expect(calculateRegistrationDays(-1)).toBe(0);
    expect(calculateRegistrationDays(startOfToday)).toBe(1);
    expect(calculateRegistrationDays(startOfToday - 40 * 86400000)).toBe(41);
  });
});

describe('db.client user-stats（redis 模式）', () => {
  const originalFetch = global.fetch;
  const originalRuntimeConfig = (window as RuntimeWindow).RUNTIME_CONFIG;

  const flushAsync = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));

  const serverStats = {
    username: 'test-user',
    totalWatchTime: 100,
    totalPlays: 2,
    lastPlayTime: 2000,
    recentRecords: [],
    avgWatchTime: 50,
    mostWatchedSource: '源',
    totalMovies: 2,
    firstWatchDate: 500,
    lastUpdateTime: 2000,
  };

  const localPlayRecord: PlayRecord = {
    ...record,
    play_time: 100,
    search_title: '',
  };

  let fetchMock: jest.Mock;
  let playRecords: Record<string, PlayRecord>;

  beforeEach(() => {
    (window as RuntimeWindow).RUNTIME_CONFIG = { STORAGE_TYPE: 'redis' };
    document.cookie = `user_auth=${encodeURIComponent(
      JSON.stringify({ username: 'test-user' }),
    )}; path=/`;
    playRecords = {};
    fetchMock = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.startsWith('/api/user/my-stats')) {
          if (method === 'DELETE') return jsonResponse({}, false);
          return jsonResponse(serverStats);
        }
        if (url.startsWith('/api/playrecords')) {
          return jsonResponse(playRecords);
        }
        return { ok: false } as Response;
      },
    );
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    document.cookie =
      'user_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    localStorage.clear();
    (window as RuntimeWindow).RUNTIME_CONFIG = originalRuntimeConfig;
    jest.restoreAllMocks();
    jest.resetModules();
  });

  it('getUserStats 首次从 API 获取并缓存，命中后返回缓存且后台同步不派发事件', async () => {
    const updates = listen('userStatsUpdated');
    const { getUserStats } = await import('./db.client');

    await expect(getUserStats()).resolves.toEqual(serverStats);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(getUserStats()).resolves.toEqual(serverStats);
    await flushAsync();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(updates).toEqual([]);
  });

  it('getUserStats 强制刷新时绕过缓存重新拉取', async () => {
    const { getUserStats } = await import('./db.client');

    await getUserStats();
    const freshStats = { ...serverStats, totalWatchTime: 999 };
    fetchMock.mockImplementationOnce(
      async () => jsonResponse(freshStats) as Response,
    );

    await expect(getUserStats(true)).resolves.toEqual(freshStats);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('服务器失败时基于本地播放记录计算统计并兜底 search_title', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/user/my-stats')) {
        return { ok: false, status: 500 } as Response;
      }
      if (url.startsWith('/api/playrecords')) {
        return jsonResponse({ 'src+1': localPlayRecord });
      }
      return { ok: false } as Response;
    });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { getUserStats } = await import('./db.client');

    const stats = await getUserStats();
    expect(stats).toMatchObject({
      username: 'test-user',
      totalWatchTime: 100,
      totalPlays: 1,
      lastPlayTime: 1000,
      firstWatchDate: 1000,
      avgWatchTime: 100,
      mostWatchedSource: '源',
      totalMovies: 1,
    });
    expect(stats.recentRecords[0].search_title).toBe('剧');
  });

  it('进度保存后通过 GET 刷新统计', async () => {
    const updates = listen('userStatsUpdated');
    const { updateUserStats } = await import('./db.client');
    await updateUserStats(record);
    expect(fetchMock).toHaveBeenCalledWith('/api/user/my-stats', undefined);
    expect(updates).toEqual([serverStats]);
  });

  it('清零请求被拒绝时保留客户端统计', async () => {
    const updates = listen('userStatsUpdated');
    const { clearUserStats } = await import('./db.client');
    await expect(clearUserStats()).rejects.toThrow();
    expect(updates).toEqual([]);
  });
});
