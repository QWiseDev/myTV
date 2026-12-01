import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import React from 'react';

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

  it('点击条目先跨访客源搜索可用源再进播放页（不固定来源）', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (String(url).includes('/api/search')) {
        return {
          ok: true,
          json: async () => ({
            results: [
              {
                source: 'xinlangapi.com',
                id: 'x9',
                title: '短剧聚合影片',
                year: '2026',
              },
              {
                source: 'mtzy.me',
                id: 'm1',
                title: '短剧聚合影片',
                year: '2026',
              },
            ],
          }),
        };
      }
      // 聚合行补拉（无 SSR 数据场景不触发，此用例走 initialData 直出）
      return { ok: true, json: async () => ({ categoryRows: [] }) };
    });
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
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    // 取服务端健康度/优先级排序后的首个可用源（标注源为 mtzy 也不例外）
    const pushedUrl = decodeURIComponent(String(mockPush.mock.calls[0][0]));
    expect(pushedUrl).toContain('/play?source=xinlangapi.com&id=x9');
    expect(pushedUrl).toContain('title=短剧聚合影片');
    // 精确搜索请求带 mode=exact 与标题/年份
    const searchEntry = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes('/api/search'),
    );
    expect(searchEntry).toBeDefined();
    const searchCall = String(searchEntry?.[0]);
    expect(searchCall).toContain('mode=exact');
    expect(decodeURIComponent(searchCall)).toContain('title=短剧聚合影片');
    expect(decodeURIComponent(searchCall)).toContain('year=2026');
  });

  it('跨源搜索失败时降级按条目标注源直跳', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (String(url).includes('/api/search')) {
        return { ok: false, json: async () => ({}) };
      }
      return { ok: true, json: async () => ({ categoryRows: [] }) };
    });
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
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    const pushedUrl = decodeURIComponent(String(mockPush.mock.calls[0][0]));
    expect(pushedUrl).toContain('/play?source=mtzy.me&id=m1');
  });

  it.each([true, false])(
    '连续选片仅按最后一部跳转（旧请求 ok=%s）',
    async (ok) => {
      const first = deferredResponse();
      global.fetch = jest
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ results: [{ source: 'match-b', id: 'b' }] }),
        });
      const GuestHome = (await import('./GuestHome')).default;
      const movies = row('电影');
      movies.items.push({ ...movies.items[0], id: 'm2', title: '第二部' });
      render(
        <GuestHome initialData={{ sources: [], categoryRows: [movies] }} />,
      );

      fireEvent.click(screen.getByText('电影聚合影片'));
      fireEvent.click(screen.getByText('第二部'));
      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith(
          expect.stringContaining('source=match-b&id=b'),
        ),
      );
      await act(async () => {
        first.resolve({
          ok,
          json: async () => ({ results: [{ source: 'match-a', id: 'a' }] }),
        });
      });
      expect(mockPush).toHaveBeenCalledTimes(1);
    },
  );

  it('离开首页后不再执行未完成选片的兜底跳转', async () => {
    const request = deferredResponse();
    global.fetch = jest.fn(() => request.promise) as unknown as typeof fetch;
    const GuestHome = (await import('./GuestHome')).default;
    const { unmount } = render(
      <GuestHome initialData={{ sources: [], categoryRows: [row('电影')] }} />,
    );
    fireEvent.click(screen.getByText('电影聚合影片'));
    unmount();
    await act(async () => {
      request.resolve({ ok: false, json: async () => ({}) });
    });
    expect(mockPush).not.toHaveBeenCalled();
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
});
