import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import SourceBrowserPage from './SourceBrowserPageClient';

const mockPush = jest.fn();
let mockSearchParams = new URLSearchParams('group=adult');

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockSearchParams,
  usePathname: () => '/source-browser',
}));

jest.mock('@/hooks/useSourceBrowserAnalytics', () => ({
  useSourceBrowserAnalytics: () => ({
    handleSourceListLoad: jest.fn(),
    handleSourceError: jest.fn(),
    handleSourceClick: jest.fn(),
    handleFilterChange: jest.fn(),
    handleSearch: jest.fn(),
  }),
}));

describe('SourceBrowserPage initial bundle & cache', () => {
  const originalFetch = global.fetch;
  const originalIntersectionObserver = global.IntersectionObserver;

  beforeEach(() => {
    mockSearchParams = new URLSearchParams('group=adult');
    mockPush.mockReset();
    global.IntersectionObserver = jest.fn(() => ({
      observe: jest.fn(),
      disconnect: jest.fn(),
      unobserve: jest.fn(),
    })) as unknown as typeof IntersectionObserver;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    global.IntersectionObserver = originalIntersectionObserver;
    jest.restoreAllMocks();
  });

  it('loads adult module in a single sites request when categories and list are bundled', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        sources: [
          {
            key: 'jp98.vip',
            name: '黄果',
            api: 'https://jp98.vip/api.php/provide/vod/',
          },
        ],
        initialCategories: [
          { type_id: 20, type_name: '国产' },
          { type_id: 57, type_name: 'AI短剧' },
        ],
        initialCategory: 57,
        initialList: {
          items: [
            {
              id: 'v1',
              title: '预加载短剧',
              poster: '',
              year: '2026',
              type_name: 'AI短剧',
              remarks: '更新至01集',
            },
          ],
          meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
        },
      }),
    });
    global.fetch = fetchMock;

    render(<SourceBrowserPage />);

    expect(await screen.findByText('预加载短剧')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'AI短剧' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      '/api/source-browser/sites?group=adult&includeCategories=1&includeList=1',
    );
  });

  it('falls back to /list when initialList is omitted and caches category page 1 in session', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (url.startsWith('/api/source-browser/sites')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sources: [
              {
                key: 'jp98.vip',
                name: '黄果',
                api: 'https://jp98.vip/api.php/provide/vod/',
              },
            ],
            initialCategories: [
              { type_id: 20, type_name: '国产' },
              { type_id: 57, type_name: 'AI短剧' },
            ],
            initialCategory: 57,
          }),
        };
      }
      if (
        url.includes('/api/source-browser/list') &&
        url.includes('type_id=57')
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: 'v57',
                title: 'AI短剧回退条目',
                poster: '',
                year: '2026',
                type_name: 'AI短剧',
                remarks: 'HD',
              },
            ],
            meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
          }),
        };
      }
      if (
        url.includes('/api/source-browser/list') &&
        url.includes('type_id=20')
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: 'v20',
                title: '国产列表条目',
                poster: '',
                year: '2026',
                type_name: '国产',
                remarks: 'HD',
              },
            ],
            meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<SourceBrowserPage />);

    expect(await screen.findByText('AI短剧回退条目')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 切换到「国产」触发一次 /list?type_id=20
    fireEvent.click(screen.getByRole('button', { name: '国产' }));
    expect(await screen.findByText('国产列表条目')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // 切回「AI短剧」应命中页内缓存，不再发网络请求
    fireEvent.click(screen.getByRole('button', { name: 'AI短剧' }));
    await waitFor(() => {
      expect(screen.getByText('AI短剧回退条目')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each<[string, string, number]>([
    ['source=guest&type_id=2', 'guest', 2],
    ['source=secondary&type_name=港台综艺&home_category=综艺', 'secondary', 98],
    ['source=secondary&home_category=综艺', 'secondary', 87],
    ['source=removed&type_name=失效分类&home_category=综艺', 'guest', 2],
  ])(
    '从首页链接 %s 加载所选来源和分类的影片',
    async (query, expectedSource, expectedId) => {
      mockSearchParams = new URLSearchParams(query);
      const list = (title: string) => ({
        items: [{ id: title, title, poster: '', year: '2026' }],
        meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
      });
      const target = `/api/source-browser/list?source=${expectedSource}&type_id=${expectedId}&page=1`;
      const fetchMock = jest.fn(async (url: string) => {
        if (url.startsWith('/api/source-browser/sites?')) {
          return {
            ok: true,
            json: async () => ({
              sources: [
                { key: 'guest', name: '首源' },
                { key: 'secondary', name: '次源' },
              ],
              initialCategories: [
                { type_id: 1, type_name: '电影' },
                { type_id: 2, type_name: '大陆综艺' },
              ],
              initialCategory: 1,
              initialList: list('默认电影'),
            }),
          };
        }
        if (url === '/api/source-browser/categories?source=secondary') {
          return {
            ok: true,
            json: async () => ({
              categories: [
                { type_id: 2, type_name: '电影' },
                { type_id: 87, type_name: '大陆综艺' },
                { type_id: 98, type_name: '港台综艺' },
              ],
            }),
          };
        }
        if (url === target)
          return { ok: true, json: async () => list('首页分区条目') };
        throw new Error(`Unexpected fetch: ${url}`);
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      render(<SourceBrowserPage />);

      expect(await screen.findByText('首页分区条目')).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledWith(target);
      expect(screen.queryByText('默认电影')).toBeNull();
    },
  );

  it('navigates directly to the selected adult source without prefer=true when clicking play', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (url.startsWith('/api/source-browser/sites')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sources: [
              {
                key: 'jp98.vip',
                name: '黄果',
                api: 'https://jp98.vip/api.php/provide/vod/',
              },
            ],
            initialCategories: [{ type_id: 57, type_name: 'AI短剧' }],
            initialCategory: 57,
            initialList: {
              items: [
                {
                  id: '39394',
                  title: '《裙下之臣：逃出魔窟》',
                  poster: '',
                  year: '2026',
                  type_name: 'AI短剧',
                  remarks: '完结',
                },
              ],
              meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
            },
          }),
        };
      }
      if (url.startsWith('/api/detail')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: '39394',
            source: 'jp98.vip',
            source_name: '黄果',
            title: '《裙下之臣：逃出魔窟》',
            year: '2026',
            episodes: ['https://jp98.vip/1.m3u8'],
            episodes_titles: ['第1集'],
            adult: true,
          }),
        };
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({}),
      };
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<SourceBrowserPage />);

    const cardTitle = await screen.findByText('《裙下之臣：逃出魔窟》');
    fireEvent.click(cardTitle);

    const playButton = await screen.findByRole('button', { name: '立即播放' });
    fireEvent.click(playButton);

    expect(mockPush).toHaveBeenCalledTimes(1);
    const pushedUrl = String(mockPush.mock.calls[0][0]);
    const parsed = new URL(pushedUrl, 'https://example.com');
    expect(parsed.pathname).toBe('/play');
    expect(parsed.searchParams.get('source')).toBe('jp98.vip');
    expect(parsed.searchParams.get('id')).toBe('39394');
    expect(parsed.searchParams.get('title')).toBe('《裙下之臣：逃出魔窟》');
    expect(parsed.searchParams.get('year')).toBe('2026');
    expect(parsed.searchParams.has('prefer')).toBe(false);
  });

  it('搜索输入防抖与回车仅发一次请求，清空可取消待发防抖，站内 URL 变更同步切换分类而不重拉 sites', async () => {
    jest.useFakeTimers();
    try {
      const fetchMock = jest.fn(async (url: string) => {
        if (url.startsWith('/api/source-browser/sites')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              sources: [
                { key: 's1', name: '源一', api: 'https://s1.test/api' },
                { key: 's2', name: '源二', api: 'https://s2.test/api' },
              ],
              initialCategories: [
                { type_id: 1, type_name: '电影' },
                { type_id: 2, type_name: '剧集' },
              ],
              initialCategory: 1,
              initialList: {
                items: [
                  { id: 'a1', title: '默认片', poster: '', year: '2026' },
                ],
                meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
              },
            }),
          };
        }
        if (url.startsWith('/api/source-browser/search')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: [
                { id: 'q1', title: '搜索结果', poster: '', year: '2025' },
              ],
              meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
            }),
          };
        }
        if (url.startsWith('/api/source-browser/list')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: [{ id: 'c2', title: '剧集片', poster: '', year: '2024' }],
              meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
            }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
      global.fetch = fetchMock as unknown as typeof fetch;

      const { rerender } = render(<SourceBrowserPage />);
      expect(await screen.findByText('默认片')).toBeInTheDocument();

      const searchInput = screen.getByPlaceholderText(
        '输入关键词搜索当前源；清空回车恢复分类浏览',
      );

      // 输入并直接回车：只应触发一次 /search
      fireEvent.change(searchInput, { target: { value: '沙丘' } });
      fireEvent.keyDown(searchInput, { key: 'Enter' });

      expect(await screen.findByText('搜索结果')).toBeInTheDocument();
      const searchCallsAfterEnter = fetchMock.mock.calls.filter(([u]) =>
        String(u).startsWith('/api/source-browser/search'),
      );
      expect(searchCallsAfterEnter).toHaveLength(1);

      // 已处于 search 模式时继续编辑输入：500ms 内不应逐字发请求
      fireEvent.change(searchInput, { target: { value: '沙丘2' } });
      expect(
        fetchMock.mock.calls.filter(([u]) =>
          String(u).startsWith('/api/source-browser/search'),
        ),
      ).toHaveLength(1);

      // 500ms 防抖前点击清空：取消待发搜索，恢复分类列表
      fireEvent.click(screen.getByRole('button', { name: '清除搜索' }));
      jest.advanceTimersByTime(600);
      await waitFor(() => {
        expect(screen.getByText('默认片')).toBeInTheDocument();
      });
      expect(
        fetchMock.mock.calls.filter(([u]) =>
          String(u).startsWith('/api/source-browser/search'),
        ),
      ).toHaveLength(1);

      // 模拟站内顶栏筛选面板跳转 URL 参数变化，仅切分类而不重拉 /sites
      mockSearchParams = new URLSearchParams('group=adult&source=s1&type_id=2');
      rerender(<SourceBrowserPage />);
      expect(await screen.findByText('剧集片')).toBeInTheDocument();
      expect(
        fetchMock.mock.calls.filter(([u]) =>
          String(u).startsWith('/api/source-browser/sites'),
        ),
      ).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
