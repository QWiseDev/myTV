/** @jest-environment node */

const mockGetConfig = jest.fn();
jest.mock('@/lib/config', () => ({ getConfig: mockGetConfig }));
jest.mock('@/lib/db', () => ({ db: {} }));
let GET: typeof import('./route').GET;

beforeAll(async () => {
  ({ GET } = await import('./route'));
});
beforeEach(() => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      success: true,
      animes: [{ animeId: 1, animeTitle: '测试' }],
    }),
  });
  mockGetConfig.mockReset().mockResolvedValue({
    DanmuConfig: { apiBaseUrl: 'https://danmu.example' },
  });
});

it.each([
  'action=unknown',
  'action=episodes&id=..%2Fsecret',
  'action=search&keyword=',
])('拒绝无效参数 %s', async (query) => {
  expect(
    (await GET(new Request(`http://localhost/api/danmaku?${query}`))).status,
  ).toBe(400);
  expect(global.fetch).not.toHaveBeenCalled();
});

it('只能向管理员配置的地址转发并拒绝重定向', async () => {
  const response = await GET(
    new Request(
      'http://localhost/api/danmaku?action=search&keyword=测试&url=https://evil.example',
    ),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    animes: [{ id: '1', title: '测试', episodeCount: 0 }],
  });
  expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toContain(
    'https://danmu.example/api/v2/search/anime?',
  );
  expect(global.fetch).toHaveBeenCalledWith(
    expect.any(URL),
    expect.objectContaining({ redirect: 'error' }),
  );
});

it('手动选集同时读取片长和弹幕颜色', async () => {
  (global.fetch as jest.Mock).mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      videoDuration: 240,
      comments: [{ p: '12.5,4,16737945,[qiyi]', m: '彩色底部弹幕' }],
    }),
  });
  const response = await GET(
    new Request('http://localhost/api/danmaku?action=comment&id=1'),
  );
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    danmu: [{ text: '彩色底部弹幕', time: 12.5, color: '#ff6699', mode: 2 }],
    metadata: { videoDuration: 240 },
  });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const url: URL = (global.fetch as jest.Mock).mock.calls[0][0];
  expect(url.searchParams.get('format')).toBe('json');
  expect(url.searchParams.get('duration')).toBe('true');
});

it('标准 JSON 不可用时兼容 ArtPlayer JSON 的颜色和位置', async () => {
  (global.fetch as jest.Mock)
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        danmuku: [{ text: '彩色弹幕', time: 12.5, color: '#FF6699', mode: 2 }],
      }),
    });
  const response = await GET(
    new Request('http://localhost/api/danmaku?action=comment&id=1'),
  );
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    danmu: [{ text: '彩色弹幕', time: 12.5, color: '#ff6699', mode: 2 }],
  });
  const url: URL = (global.fetch as jest.Mock).mock.calls[1][0];
  expect(url.searchParams.get('format')).toBe('artplayer.json');
});

it.each([20_000, 5_000])(
  '手动选集采样 %i 条时保留整集的代表性弹幕',
  async (limit) => {
    const comments = Array.from({ length: 24_000 }, (_, i) => ({
      t: i / 10,
      m: '弹幕',
    }));
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ comments }),
    });
    const response = await GET(
      new Request(
        'http://localhost/api/danmaku?action=comment&id=1&limit=' + limit,
      ),
    );
    const { danmu } = await response.json();
    expect(danmu).toHaveLength(limit);
    expect(danmu[0].time).toBe(0);
    expect(danmu[limit / 2].time).toBeCloseTo(1200, 0);
    expect(danmu[limit - 1].time).toBe(2399.9);
  },
);

it('未配置服务时返回可操作提示', async () => {
  mockGetConfig.mockResolvedValue({});
  const response = await GET(
    new Request('http://localhost/api/danmaku?action=search&keyword=test'),
  );
  expect(response.status).toBe(503);
  expect(global.fetch).not.toHaveBeenCalled();
});

it('不将上游业务错误当作空数据或回显敏感信息', async () => {
  (global.fetch as jest.Mock).mockResolvedValue({
    ok: true,
    json: async () => ({ success: false, errorMessage: 'secret-token' }),
  });
  const response = await GET(
    new Request('http://localhost/api/danmaku?action=comment&id=1'),
  );
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain('secret-token');
});

it('允许向管理端配置的内网弹幕服务转发（如 docker 内网 danmu-api）', async () => {
  mockGetConfig.mockResolvedValue({
    DanmuConfig: { apiBaseUrl: 'http://danmu-api:9321/klm' },
  });
  const response = await GET(
    new Request('http://localhost/api/danmaku?action=search&keyword=test', {
      headers: { 'x-forwarded-for': '203.0.113.11' },
    }),
  );
  expect(response.status).toBe(200);
  expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toContain(
    'http://danmu-api:9321/klm/api/v2/search/anime?',
  );
});

it('拒绝指向内网或回环地址的用户可控弹幕地址', async () => {
  const response = await GET(
    new Request(
      'http://localhost/api/danmaku?action=search&keyword=test&url=http://127.0.0.1:9321',
      { headers: { 'x-forwarded-for': '203.0.113.12' } },
    ),
  );
  // 用户传入的 url 参数被忽略，仍只向管理端配置的地址转发
  expect(response.status).toBe(200);
  expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toContain(
    'https://danmu.example/api/v2/search/anime?',
  );
});

it('游客请求超过每分钟 60 次时返回 429', async () => {
  const ip = '203.0.113.88';
  for (let i = 0; i < 60; i++) {
    const res = await GET(
      new Request('http://localhost/api/danmaku?action=search&keyword=test', {
        headers: { 'x-forwarded-for': ip },
      }),
    );
    expect(res.status).toBe(200);
  }
  const throttled = await GET(
    new Request('http://localhost/api/danmaku?action=search&keyword=test', {
      headers: { 'x-forwarded-for': ip },
    }),
  );
  expect(throttled.status).toBe(429);
  expect(Number(throttled.headers.get('Retry-After'))).toBeGreaterThan(0);
});

export {};
