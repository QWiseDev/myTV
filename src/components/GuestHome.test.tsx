import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import React from 'react';
import { renderToString } from 'react-dom/server';

const mockPush = jest.fn();

function deferredResponse() {
  type TestResponse = Pick<Response, 'ok' | 'json'>;
  let resolve!: (response: TestResponse) => void;
  const promise = new Promise<TestResponse>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

describe('GuestHome 多源聚合分区', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    mockPush.mockReset();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    document.cookie =
      'user_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    document.cookie = 'auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    jest.restoreAllMocks();
  });

  const row = (
    typeName: string,
    overrides?: Partial<Record<string, unknown>>,
  ) => ({
    typeId: '1',
    typeName,
    items: [
      {
        id: 'm1',
        title: `${typeName}聚合影片`,
        poster: '',
        year: '2026',
        type_name: typeName,
        remarks: 'HD',
        sourceKey: 'mtzy.me',
        sourceName: '奶茶',
      },
    ],
    ...overrides,
  });

  it('SSR 直出聚合分类行且零额外请求（不固定来源展示）', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const GuestHome = (await import('./GuestHome')).default;
    render(
      <GuestHome
        initialData={{
          sources: [
            {
              key: 'mtzy.me',
              name: '奶茶',
              api: 'https://mtzy.me/api.php/provide/vod/',
            },
            {
              key: 'iqiyizyapi.com',
              name: '爱奇艺',
              api: 'https://iqiyizyapi.com/api.php/provide/vod/',
            },
          ],
          categoryRows: [row('电影'), row('连续剧')],
        }}
      />,
    );

    expect(screen.getByText('电影聚合影片')).toBeInTheDocument();
    expect(screen.getByText('连续剧聚合影片')).toBeInTheDocument();
    // 首页不固定来源：不渲染来源角标
    expect(screen.queryByText('奶茶')).not.toBeInTheDocument();
    // SSR 直出后不再请求聚合接口
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('无 initialData 时补拉 /api/guest-home/rows 一次', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        categoryRows: [
          {
            typeId: '1',
            typeName: '综艺',
            items: [
              {
                id: 'v1',
                title: '补拉聚合综艺',
                poster: '',
                year: '2026',
                type_name: '综艺',
                remarks: '第3期',
                sourceKey: 'bfzy.tv',
                sourceName: '暴风',
              },
            ],
          },
        ],
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const GuestHome = (await import('./GuestHome')).default;
    render(<GuestHome />);

    expect(await screen.findByText('补拉聚合综艺')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/guest-home/rows');
  });

  it('跨源分区的更多链接使用实际条目的来源和分类名', async () => {
    const movies = row('电影');
    const item = movies.items[0];
    movies.items = [
      { ...item, sourceKey: '' },
      { ...item, id: 'a2', sourceKey: 'secondary', type_name: '动作片' },
    ];
    const GuestHome = (await import('./GuestHome')).default;
    render(
      <GuestHome
        initialData={{
          sources: [{ key: 'primary', name: '主源', api: '' }],
          categoryRows: [movies],
        }}
      />,
    );

    const link = screen.getByRole<HTMLAnchorElement>('link', { name: '更多' });
    expect(link.pathname).toBe('/source-browser');
    expect(Object.fromEntries(new URL(link.href).searchParams)).toEqual({
      source: 'secondary',
      type_name: '动作片',
      home_category: '电影',
    });
  });

  it.each([undefined, 'primary'])(
    '缺少条目来源的旧缓存使用可确认的首选源和分区名（%s）',
    async (sourceKey) => {
      const sources = sourceKey
        ? [{ key: sourceKey, name: '主源', api: '' }]
        : [];
      const movies = row('电影');
      movies.items[0].sourceKey = '';
      movies.items[0].type_name = '动作片';
      const GuestHome = (await import('./GuestHome')).default;
      render(<GuestHome initialData={{ sources, categoryRows: [movies] }} />);
      const link = screen.getByRole<HTMLAnchorElement>('link', {
        name: '更多',
      });
      expect(Object.fromEntries(new URL(link.href).searchParams)).toEqual({
        ...(sourceKey && { source: sourceKey }),
        type_name: '电影',
        home_category: '电影',
      });
    },
  );

  it('补拉接口失败时显示内容准备中提示', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ categoryRows: [] }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const GuestHome = (await import('./GuestHome')).default;
    render(<GuestHome />);

    expect(
      await screen.findByText('内容准备中，请稍后刷新重试'),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('StrictMode 与同页空 SSR 数据更新仍能接收正在进行的补拉', async () => {
    const request = deferredResponse();
    const fetchMock = jest.fn(() => request.promise);
    global.fetch = fetchMock as unknown as typeof fetch;
    const GuestHome = (await import('./GuestHome')).default;
    const { rerender } = render(
      <React.StrictMode>
        <GuestHome />
      </React.StrictMode>,
    );
    rerender(
      <React.StrictMode>
        <GuestHome initialData={{ sources: [], categoryRows: [] }} />
      </React.StrictMode>,
    );
    await act(async () => {
      request.resolve({
        ok: true,
        json: async () => ({ categoryRows: [row('综艺')] }),
      });
    });

    expect(screen.getByText('综艺聚合影片')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('同页更新显示新的 SSR 分区，过期的补拉结果不能覆盖它', async () => {
    const request = deferredResponse();
    global.fetch = jest.fn(() => request.promise) as unknown as typeof fetch;
    const GuestHome = (await import('./GuestHome')).default;
    const { rerender } = render(<GuestHome />);
    rerender(
      <GuestHome initialData={{ sources: [], categoryRows: [row('电影')] }} />,
    );
    await act(async () => {
      request.resolve({
        ok: true,
        json: async () => ({ categoryRows: [row('短剧')] }),
      });
    });

    expect(screen.getByText('电影聚合影片')).toBeInTheDocument();
    expect(screen.queryByText('短剧聚合影片')).not.toBeInTheDocument();
  });

  it('访客首页挂载时清理残留登录 cookie', async () => {
    document.cookie = `user_auth=${encodeURIComponent(
      JSON.stringify({ username: 'qiuwei', role: 'owner' }),
    )}; path=/`;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ categoryRows: [] }),
    }) as unknown as typeof fetch;

    const GuestHome = (await import('./GuestHome')).default;
    render(
      <GuestHome
        initialData={{
          sources: [
            {
              key: 'iqiyizyapi.com',
              name: '爱奇艺',
              api: 'https://iqiyizyapi.com/api.php/provide/vod/',
            },
          ],
        }}
      />,
    );

    await waitFor(() => {
      expect(document.cookie).not.toContain('user_auth=');
    });
  });

  it('访客首屏水合时保留服务器响应后写入的登录 Cookie', async () => {
    const GuestHome = (await import('./GuestHome')).default;
    const page = (
      <GuestHome initialData={{ sources: [], categoryRows: [row('电影')] }} />
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(page);
    document.body.appendChild(container);

    const currentSession = encodeURIComponent(
      JSON.stringify({
        username: 'viewer',
        signature: 'session-fixture',
        timestamp: Date.now(),
      }),
    );
    document.cookie = `user_auth=${currentSession}; Path=/`;

    await act(async () => {
      render(page, { container, hydrate: true });
    });

    expect(document.cookie).toContain(`user_auth=${currentSession}`);
  });

  it('点击条目立即跳转 /play 并携带兜底源（不阻塞在首页等待 /api/search）', async () => {
    const fetchMock = jest.fn(
      (_url: string) =>
        new Promise(() => {
          // 刻意保持挂起，验证点击不会阻塞在首页等待搜索返回
        }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const GuestHome = (await import('./GuestHome')).default;
    render(
      <GuestHome
        initialData={{
          sources: [
            {
              key: 'mtzy.me',
              name: '奶茶',
              api: 'https://mtzy.me/api.php/provide/vod/',
            },
          ],
          categoryRows: [row('短剧')],
        }}
      />,
    );

    fireEvent.click(screen.getByText('短剧聚合影片'));
    // 同步立即触发跳转，不等待 /api/search 返回
    expect(mockPush).toHaveBeenCalledTimes(1);
    const pushedUrl = String(mockPush.mock.calls[0][0]);
    const parsedUrl = new URL(pushedUrl, 'http://localhost');
    expect(parsedUrl.pathname).toBe('/play');
    expect(parsedUrl.searchParams.get('title')).toBe('短剧聚合影片');
    expect(parsedUrl.searchParams.get('year')).toBe('2026');
    expect(parsedUrl.searchParams.get('fsource')).toBe('mtzy.me');
    expect(parsedUrl.searchParams.get('fid')).toBe('m1');
    expect(parsedUrl.searchParams.get('source')).toBeNull();

    // 同时并行预热与 /play 页同键的精确搜索请求
    const searchEntry = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes('/api/search'),
    );
    expect(searchEntry).toBeDefined();
    const searchCall = String(searchEntry?.[0]);
    expect(searchCall).toContain('mode=exact');
    expect(decodeURIComponent(searchCall)).toContain('title=短剧聚合影片');
    expect(decodeURIComponent(searchCall)).toContain('year=2026');
  });

  it('条目无标题时直接按标注源跳转 /play', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
    }) as unknown as typeof fetch;

    const GuestHome = (await import('./GuestHome')).default;
    const untitledRow = row('短剧');
    untitledRow.items[0] = { ...untitledRow.items[0], title: '' };
    render(
      <GuestHome
        initialData={{
          sources: [
            {
              key: 'mtzy.me',
              name: '奶茶',
              api: 'https://mtzy.me/api.php/provide/vod/',
            },
          ],
          categoryRows: [untitledRow],
        }}
      />,
    );

    const card = screen.getByRole('button');
    fireEvent.click(card);
    expect(mockPush).toHaveBeenCalledTimes(1);
    const pushedUrl = decodeURIComponent(String(mockPush.mock.calls[0][0]));
    expect(pushedUrl).toContain('/play?source=mtzy.me&id=m1');
  });

  it('顶部不显示空置「精选推荐」标题，并用 HeroCarousel 展示本地继续播放记录', async () => {
    localStorage.clear();
    const { saveGuestPlayRecord } = await import('@/lib/guest-play-records');
    saveGuestPlayRecord('mtzy.me', 'local1', {
      title: '本地续播大片',
      source_name: '奶茶',
      cover: 'https://img/local-hero.jpg',
      year: '2026',
      index: 3,
      total_episodes: 24,
      play_time: 600,
      total_time: 2400,
      save_time: Date.now(),
      search_title: '本地续播大片',
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ info: {} }),
    }) as unknown as typeof fetch;

    const GuestHome = (await import('./GuestHome')).default;
    render(
      <GuestHome
        initialData={{
          sources: [
            {
              key: 'mtzy.me',
              name: '奶茶',
              api: 'https://mtzy.me/api.php/provide/vod/',
            },
          ],
          categoryRows: [row('电影')],
        }}
      />,
    );

    expect(screen.queryByText('精选推荐')).not.toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: '本地续播大片' }),
    ).toBeInTheDocument();
    expect(screen.getByText('继续观看')).toBeInTheDocument();
    expect(screen.getByText('看到第 3 集 / 共 24 集')).toBeInTheDocument();
    localStorage.clear();
  });

  it('封面加载失败时按 sourceKey:id 准确降级为无封面占位', async () => {
    const movieRow = row('电影');
    movieRow.items[0].poster = 'https://img.example.com/broken.jpg';

    const GuestHome = (await import('./GuestHome')).default;
    render(
      <GuestHome
        initialData={{
          sources: [{ key: 'mtzy.me', name: '奶茶', api: '' }],
          categoryRows: [movieRow],
        }}
      />,
    );

    const img = screen.getByAltText('电影聚合影片');
    fireEvent.error(img);

    expect(screen.getByText('无封面')).toBeInTheDocument();
  });

  it('访客首页优先展示管理员自定义 Banner，其余帧位由访客规则补齐', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ info: {} }),
    }) as unknown as typeof fetch;

    const GuestHome = (await import('./GuestHome')).default;
    const movieRow = row('电影');
    movieRow.items[0].poster = 'https://img/movie-guest.jpg';

    render(
      <GuestHome
        initialData={{
          sources: [{ key: 'mtzy.me', name: '奶茶', api: '' }],
          categoryRows: [movieRow],
        }}
        customBanners={[
          {
            id: 'gb1',
            title: '访客置顶精选',
            backdrop: 'https://img/guest-custom-wide.jpg',
            badgeLabel: '站长推荐',
          },
        ]}
      />,
    );

    expect(
      screen.getByRole('heading', { name: '访客置顶精选' }),
    ).toBeInTheDocument();
    expect(screen.getByText('站长推荐')).toBeInTheDocument();
    const thumbs = Array.from(
      document.querySelectorAll('.scrollbar-hide a[aria-label]'),
    ).map((a) => a.getAttribute('aria-label'));
    expect(thumbs).toEqual(['播放 访客置顶精选', '播放 电影聚合影片']);
  });
});
