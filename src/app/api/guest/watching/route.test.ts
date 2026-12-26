/**
 * @jest-environment node
 */

export {};

const mockResolveActiveRequestUser = jest.fn();
const mockRequireGuestAccessOrResponse = jest.fn();
const mockGetCacheHash = jest.fn();
const mockSetCacheHashField = jest.fn();
const mockDeleteCacheHashField = jest.fn();

jest.mock('@/lib/guest-access.server', () => ({
  resolveActiveRequestUser: mockResolveActiveRequestUser,
}));

jest.mock('@/lib/guest-source', () => ({
  requireGuestAccessOrResponse: mockRequireGuestAccessOrResponse,
}));

jest.mock('@/lib/db', () => ({
  db: {
    getCacheHash: mockGetCacheHash,
    setCacheHashField: mockSetCacheHashField,
    deleteCacheHashField: mockDeleteCacheHashField,
  },
}));

describe('/api/guest/watching', () => {
  let POST: typeof import('./route').POST;
  let DELETE: typeof import('./route').DELETE;
  let resetGuestWatchingCleanupThrottleForTests: typeof import('./route').resetGuestWatchingCleanupThrottleForTests;
  let NextRequest: typeof import('next/server').NextRequest;

  beforeAll(async () => {
    ({ NextRequest } = await import('next/server'));
    ({ POST, DELETE, resetGuestWatchingCleanupThrottleForTests } =
      await import('./route'));
  });

  beforeEach(() => {
    mockResolveActiveRequestUser.mockReset().mockResolvedValue(null);
    mockRequireGuestAccessOrResponse.mockReset().mockResolvedValue(null);
    mockGetCacheHash.mockReset().mockResolvedValue({});
    mockSetCacheHashField.mockReset().mockResolvedValue(undefined);
    mockDeleteCacheHashField.mockReset().mockResolvedValue(undefined);
    resetGuestWatchingCleanupThrottleForTests();
  });

  it('访客心跳以服务端 IP 与时间戳写入 cache:guest_watching', async () => {
    const req = new NextRequest('http://localhost:3000/api/guest/watching', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.10',
      },
      body: JSON.stringify({
        visitorId: 'abc123456789',
        title: '三体',
        sourceName: '奶茶',
        index: 5,
        totalEpisodes: 30,
        playTime: 610,
        totalTime: 2700,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockSetCacheHashField).toHaveBeenCalledTimes(1);
    const [hashKey, field, entry, ttl] = mockSetCacheHashField.mock.calls[0];
    expect(hashKey).toBe('guest_watching');
    expect(field).toBe('203.0.113.10#abc123456789');
    expect(entry.ip).toBe('203.0.113.10');
    expect(entry.title).toBe('三体');
    expect(entry.index).toBe(5);
    expect(typeof entry.saveTime).toBe('number');
    expect(ttl).toBe(25 * 60 * 60);
  });

  it('连续心跳在清理间隔内跳过整 Hash 扫描', async () => {
    const request = (ip: string) =>
      new NextRequest('http://localhost:3000/api/guest/watching', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': ip,
        },
        body: JSON.stringify({
          visitorId: 'abc123456789',
          title: '三体',
          sourceName: '奶茶',
          index: 5,
          totalEpisodes: 30,
          playTime: 610,
          totalTime: 2700,
        }),
      });

    await POST(request('203.0.113.11'));
    mockGetCacheHash.mockClear();
    await POST(request('203.0.113.12'));

    expect(mockGetCacheHash).not.toHaveBeenCalled();
    expect(mockSetCacheHashField).toHaveBeenCalledTimes(2);
  });

  it('已登录用户上报直接跳过，不写入访客表', async () => {
    mockResolveActiveRequestUser.mockResolvedValue({ username: 'alice' });
    const req = new NextRequest('http://localhost:3000/api/guest/watching', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        visitorId: 'abc123456789',
        title: '三体',
        sourceName: '奶茶',
        index: 1,
      }),
    });

    const res = await POST(req);
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.skipped).toBe(true);
    expect(mockSetCacheHashField).not.toHaveBeenCalled();
  });

  it('访客访问关闭时拒绝未登录心跳且不写入访客表', async () => {
    mockRequireGuestAccessOrResponse.mockResolvedValue(
      new Response(JSON.stringify({ error: '访客访问已关闭，请登录后使用' }), {
        status: 401,
      }),
    );
    const req = new NextRequest('http://localhost:3000/api/guest/watching', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        visitorId: 'abc123456789',
        title: '三体',
        sourceName: '奶茶',
        index: 1,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(mockSetCacheHashField).not.toHaveBeenCalled();
  });

  it('同 IP 超过 5 个活跃会话时自动淘汰最旧会话', async () => {
    const now = Date.now();
    mockGetCacheHash.mockResolvedValue({
      '198.51.100.2#v11111111': {
        visitorId: 'v11111111',
        ip: '198.51.100.2',
        title: '旧1',
        sourceName: '源',
        index: 1,
        totalEpisodes: 1,
        playTime: 10,
        totalTime: 100,
        saveTime: now - 50000,
      },
      '198.51.100.2#v22222222': {
        visitorId: 'v22222222',
        ip: '198.51.100.2',
        title: '旧2',
        sourceName: '源',
        index: 1,
        totalEpisodes: 1,
        playTime: 10,
        totalTime: 100,
        saveTime: now - 40000,
      },
      '198.51.100.2#v33333333': {
        visitorId: 'v33333333',
        ip: '198.51.100.2',
        title: '旧3',
        sourceName: '源',
        index: 1,
        totalEpisodes: 1,
        playTime: 10,
        totalTime: 100,
        saveTime: now - 30000,
      },
      '198.51.100.2#v44444444': {
        visitorId: 'v44444444',
        ip: '198.51.100.2',
        title: '旧4',
        sourceName: '源',
        index: 1,
        totalEpisodes: 1,
        playTime: 10,
        totalTime: 100,
        saveTime: now - 20000,
      },
      '198.51.100.2#v55555555': {
        visitorId: 'v55555555',
        ip: '198.51.100.2',
        title: '旧5',
        sourceName: '源',
        index: 1,
        totalEpisodes: 1,
        playTime: 10,
        totalTime: 100,
        saveTime: now - 10000,
      },
    });

    const req = new NextRequest('http://localhost:3000/api/guest/watching', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.2',
      },
      body: JSON.stringify({
        visitorId: 'v66666666',
        title: '新片',
        sourceName: '源',
        index: 1,
        totalEpisodes: 1,
        playTime: 30,
        totalTime: 100,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockDeleteCacheHashField).toHaveBeenCalledWith(
      'guest_watching',
      '198.51.100.2#v11111111',
    );
  });

  it('DELETE 按当前请求 IP + visitorId 精准删除访客条目', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/guest/watching?visitorId=abc123456789',
      {
        method: 'DELETE',
        headers: { 'x-forwarded-for': '203.0.113.10' },
      },
    );

    const res = await DELETE(req);
    expect(res.status).toBe(200);
    expect(mockDeleteCacheHashField).toHaveBeenCalledWith(
      'guest_watching',
      '203.0.113.10#abc123456789',
    );
  });
});
