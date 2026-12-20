/** @jest-environment node */

const mockGetConfig = jest.fn();
jest.mock('@/lib/config', () => ({ getConfig: mockGetConfig }));
jest.mock('@/lib/db', () => ({ db: {} }));
let GET: typeof import('./route').GET;
let clearKlmSearchCache: typeof import('@/lib/danmu/klm').clearKlmSearchCache;

beforeAll(async () => {
  ({ clearKlmSearchCache } = await import('@/lib/danmu/klm'));
  ({ GET } = await import('./route'));
});
beforeEach(() => {
  clearKlmSearchCache();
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
  'action=search_episodes&anime=',
  'action=search_episodes&anime=测试&episode=abc',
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

it('代理 search_episodes 返回规范化分集小标题列表', async () => {
  (global.fetch as jest.Mock).mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      success: true,
      animes: [
        {
          animeId: 1001,
          animeTitle: '庆余年 (2019)',
          episodes: [
            { episodeId: 2001, episodeTitle: '第1集 范闲初入京都' },
            { episodeId: 2002, title: '第2集 鸡腿姑娘' },
            { episodeId: 2003, episodeTitle: '   ' },
          ],
        },
        {
          animeTitle: '无分集条目',
          episodes: [],
        },
      ],
    }),
  });

  const response = await GET(
    new Request(
      'http://localhost/api/danmaku?action=search_episodes&anime=庆余年&episode=1',
    ),
  );
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    animes: [
      {
        animeId: '1001',
        animeTitle: '庆余年 (2019)',
        episodes: [
          { episodeId: '2001', episodeTitle: '第1集 范闲初入京都' },
          { episodeId: '2002', episodeTitle: '第2集 鸡腿姑娘' },
        ],
      },
    ],
  });

  const url = new URL(String((global.fetch as jest.Mock).mock.calls[0][0]));
  expect(url.pathname).toBe('/api/v2/search/episodes');
  expect(url.searchParams.get('anime')).toBe('庆余年');
  expect(url.searchParams.get('episode')).toBe('1');
});

it('支持长播放链接搜索并透传 typeDescription（链接解析）', async () => {
  const longLink =
    'https://www.iqiyi.com/v_1234567890abcdef.html https://v.qq.com/x/cover/rjae621myqca41h/i0032qxbi2v.html@-15&extra=' +
    'a'.repeat(120);
  (global.fetch as jest.Mock).mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      success: true,
      animes: [
        {
          animeId: 0,
          animeTitle: longLink,
          typeDescription: '链接解析',
          episodeCount: 1,
        },
      ],
    }),
  });

  const response = await GET(
    new Request(
      `http://localhost/api/danmaku?action=search&keyword=${encodeURIComponent(longLink)}`,
    ),
  );
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    animes: [
      {
        id: '0',
        title: longLink,
        episodeCount: 1,
        typeDescription: '链接解析',
      },
    ],
  });
});

it('支持导出 ASS 弹幕字幕并在上游限流时返回 429', async () => {
  (global.fetch as jest.Mock).mockResolvedValueOnce({
    ok: true,
    status: 200,
    text: async () => '[Script Info]\nTitle: dan-any ass\n',
  });

  const response = await GET(
    new Request('http://localhost/api/danmaku?action=export_ass&id=1797'),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toContain('text/x-ssa');
  expect(response.headers.get('Content-Disposition')).toContain(
    'danmaku-1797.ass',
  );
  expect(await response.text()).toContain('[Script Info]');

  (global.fetch as jest.Mock).mockResolvedValueOnce({
    ok: false,
    status: 429,
  });
  const limited = await GET(
    new Request('http://localhost/api/danmaku?action=comment&id=1797'),
  );
  expect(limited.status).toBe(429);
  expect((await limited.json()).error).toContain('RATE_LIMIT_MAX_REQUESTS');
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
