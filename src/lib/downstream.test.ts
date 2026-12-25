/** @jest-environment node */
import { getConfig } from '@/lib/config';
import { generateSearchVariants } from '@/lib/media/search-variants';
import { clearSearchCache, getCachedSearchPage } from '@/lib/search-cache';
import { getSiteHealthSnapshot, resetSiteHealth } from '@/lib/site-health';

import { getDetailFromApi, searchFromApi } from './downstream';

jest.mock('@/lib/config', () => ({
  API_CONFIG: {
    search: {
      path: '?ac=videolist&wd=',
      pagePath: '?ac=videolist&wd={query}&pg={page}',
      headers: {},
    },
    detail: {
      path: '?ac=videolist&ids=',
      headers: {},
    },
  },
  getConfig: jest.fn(),
}));

const apiSite = {
  key: 'mtzy.me',
  name: '茅台资源',
  api: 'https://caiji.maotaizy.cc/api.php/provide/vod',
  detail: 'https://mtzy.me',
};

function mockJsonResponse(data: unknown, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    json: async () => data,
  } as Response);
}

function mockTextResponse(html: string, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    text: async () => html,
  } as Response);
}

test('带书名号和冒号的标题保留原始搜索和两级回退顺序', () => {
  expect(generateSearchVariants(' 《片名：副题》 ').slice(0, 3)).toEqual([
    '《片名：副题》',
    '片名：副题',
    '片名 副题',
  ]);
});

describe('getDetailFromApi', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('uses standard JSON detail before HTML detail when episodes are available', async () => {
    const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
    fetchMock.mockReturnValue(
      mockJsonResponse({
        list: [
          {
            vod_id: 131288,
            vod_name: '低智商犯罪',
            vod_pic: 'https://example.com/poster.jpg',
            vod_year: '2025',
            vod_play_url:
              '第01集$https://example.com/ep1/index.m3u8#第02集$https://example.com/ep2/index.m3u8',
          },
        ],
      }),
    );

    const result = await getDetailFromApi(apiSite, '131288');

    expect(result.episodes).toEqual([
      'https://example.com/ep1/index.m3u8',
      'https://example.com/ep2/index.m3u8',
    ]);
    expect(result.episodes_titles).toEqual(['第01集', '第02集']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://caiji.maotaizy.cc/api.php/provide/vod?ac=videolist&ids=131288',
    );
  });

  test('falls back to HTML detail when standard JSON detail fails', async () => {
    const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    fetchMock
      .mockReturnValueOnce(mockJsonResponse({}, false, 500))
      .mockReturnValueOnce(
        mockTextResponse(
          '<h1>低智商犯罪</h1><a href="$https://example.com/ep1/index.m3u8">第01集</a>',
        ),
      );

    const result = await getDetailFromApi(apiSite, '131288');

    expect(result.episodes).toEqual(['https://example.com/ep1/index.m3u8']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://mtzy.me/index.php/vod/detail/id/131288.html',
    );
  });

  test('handles numeric vod_year and missing vod_content without throwing', async () => {
    const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
    fetchMock.mockReturnValueOnce(
      mockJsonResponse({
        list: [
          {
            vod_id: 200,
            vod_name: '数字年份测试',
            vod_pic: 'https://example.com/poster.jpg',
            vod_year: 2025,
            vod_play_url: '第01集$https://example.com/ep1/index.m3u8',
          },
        ],
      }),
    );

    const result = await getDetailFromApi(apiSite, '200');
    expect(result.year).toBe('2025');
    expect(result.desc).toBe('');
    expect(result.episodes).toEqual(['https://example.com/ep1/index.m3u8']);
  });
});

describe('searchFromApi 变体优化与分页修复', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn();
    clearSearchCache();
    resetSiteHealth();
    (getConfig as jest.Mock).mockResolvedValue({
      SiteConfig: {
        SearchDownstreamMaxPage: 3,
      },
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('取消共享搜索仅在最后一个使用者退出后停止回源，不写入故障缓存', async () => {
    const fetchMock = jest.mocked(fetch);
    let upstream: AbortSignal | null | undefined;
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          upstream = init?.signal;
          upstream?.addEventListener('abort', () =>
            reject(new DOMException('取消', 'AbortError')),
          );
        }),
    );
    const first = new AbortController();
    const second = new AbortController();
    const query = '死神来了：血脉诅咒';
    const a = searchFromApi(apiSite, query, { signal: first.signal });
    const b = searchFromApi(apiSite, query, { signal: second.signal });
    first.abort();
    expect(upstream?.aborted).toBe(false);
    second.abort();
    expect(upstream?.aborted).toBe(true);
    await Promise.allSettled([a, b]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getCachedSearchPage(apiSite.key, query, 1)).toBeNull();
    expect(getSiteHealthSnapshot()).toEqual([]);
  });

  test('快速搜索超时不污染并发普通查询、共享缓存或熔断统计', async () => {
    const fetchMock = jest.mocked(fetch);
    let finishNormal!: (response: Response) => void;
    fetchMock
      .mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('超时', 'AbortError')),
            ),
          ),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishNormal = resolve;
          }),
      );
    const fast = searchFromApi(apiSite, '三体', {
      fast: true,
      skipVariants: true,
      timeoutMs: 1,
    });
    const normal = searchFromApi(apiSite, '三体');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await fast).toEqual([]);
    expect(getCachedSearchPage(apiSite.key, '三体', 1)).toBeNull();
    expect(getSiteHealthSnapshot()).toEqual([]);
    finishNormal(
      await mockJsonResponse({
        list: [
          {
            vod_id: 1,
            vod_name: '三体',
            vod_play_url: 'HD$https://cdn.example/1.m3u8',
          },
        ],
      }),
    );
    expect(await normal).toHaveLength(1);
    expect(await searchFromApi(apiSite, '三体')).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('原始关键词首查已命中时不再白发多余变体请求', async () => {
    const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
    fetchMock.mockReturnValue(
      mockJsonResponse({
        pagecount: 1,
        list: [
          {
            vod_id: '101',
            vod_name: '死神来了：血脉诅咒',
            vod_pic: '',
            vod_year: '2025',
            vod_play_url: 'HD$https://cdn.example/101.m3u8',
          },
        ],
      }),
    );

    const results = await searchFromApi(apiSite, '死神来了：血脉诅咒');
    expect(results).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('第一页声明 pagecount > 1 时按 SearchDownstreamMaxPage 正常拉取后续页', async () => {
    const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
    fetchMock
      .mockReturnValueOnce(
        mockJsonResponse({
          pagecount: 2,
          list: [
            {
              vod_id: '201',
              vod_name: '测试剧集1',
              vod_pic: '',
              vod_year: '2026',
              vod_play_url: '第1集$https://cdn.example/201.m3u8',
            },
          ],
        }),
      )
      .mockReturnValueOnce(
        mockJsonResponse({
          pagecount: 2,
          list: [
            {
              vod_id: '202',
              vod_name: '测试剧集2',
              vod_pic: '',
              vod_year: '2026',
              vod_play_url: '第1集$https://cdn.example/202.m3u8',
            },
          ],
        }),
      );

    const results = await searchFromApi(apiSite, '测试剧集');
    expect(results.map((r) => r.id)).toEqual(['201', '202']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain('pg=2');
  });

  test('坏站无视搜索词返回全站最新列表时拦截无关条目且禁止继续翻页', async () => {
    const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
    const junkList = Array.from({ length: 20 }, (_, i) => ({
      vod_id: `junk-${i}`,
      vod_name: `无关最新电影${i}`,
      vod_pic: '',
      vod_year: '2026',
      vod_play_url: `HD$https://cdn.example/junk-${i}.m3u8`,
    }));

    fetchMock.mockReturnValue(
      mockJsonResponse({
        pagecount: 300,
        list: junkList,
      }),
    );

    const results = await searchFromApi(apiSite, 'zz不存在影片测试98765');
    expect(results).toEqual([]);
    // 只查了第 1 页，绝不继续拉第 2~5 页
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('maxPages 为 1 时即使第一页声明多页也不再拉取后续分页', async () => {
    const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
    fetchMock.mockReturnValue(
      mockJsonResponse({
        pagecount: 5,
        list: [
          {
            vod_id: '301',
            vod_name: '现在就出发第四季',
            vod_pic: '',
            vod_year: '2026',
            vod_play_url: '第1期$https://cdn.example/301.m3u8',
          },
        ],
      }),
    );

    const results = await searchFromApi(apiSite, '现在就出发第四季', {
      maxPages: 1,
    });
    expect(results).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
