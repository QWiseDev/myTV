/**
 * @jest-environment node
 */

const mockRequireUser = jest.fn();
const mockEnsureUserAccessOrResponse = jest.fn();
const mockGetAvailableApiSites = jest.fn();
const mockGetGuestSources = jest.fn();
const mockSiteTimeout = jest.fn();
const mockGetAdultApiSites = jest.fn();
const mockGetCacheTime = jest.fn();
const mockGetConfig = jest.fn();
const mockSearchFromApi = jest.fn();
const mockProbeSiteSearchHealth = jest.fn();
const mockShouldSkipSiteSearch = jest.fn();

jest.mock('@/lib/auth', () => ({
  requireUser: mockRequireUser,
}));

jest.mock('@/lib/user-access', () => ({
  ensureUserAccessOrResponse: mockEnsureUserAccessOrResponse,
}));

jest.mock('@/lib/guest-source', () => ({
  getGuestSources: mockGetGuestSources,
  requireGuestAccessOrResponse: async () => null,
  checkGuestRateLimit: () => null,
}));

jest.mock('@/lib/config', () => ({
  BUILT_IN_ADULT_SOURCES: [
    {
      key: 'jp98.vip',
      name: '黄果',
      api: 'https://jp98.vip/api.php/provide/vod/',
    },
  ],
  getAvailableApiSites: mockGetAvailableApiSites,
  getAdultApiSites: mockGetAdultApiSites,
  getCacheTime: mockGetCacheTime,
  getConfig: mockGetConfig,
}));

jest.mock('@/lib/downstream', () => ({
  searchFromApi: mockSearchFromApi,
  probeSiteSearchHealth: mockProbeSiteSearchHealth,
}));

const mockReadAllCachedSourceCategories = jest.fn();

jest.mock('@/lib/site-health', () => ({
  getSiteHealthState: jest.fn(() => ({
    state: 'closed',
    consecutiveFailures: 0,
    ewmaLatencyMs: null,
  })),
  getSiteSearchTimeoutMs: mockSiteTimeout,
  isSearchTimeoutError: jest.fn(() => false),
  markSiteSearchFailure: jest.fn(),
  SEARCH_SITE_TIMEOUT_MS: 8000,
  shouldSkipSiteSearch: mockShouldSkipSiteSearch,
}));

jest.mock('@/lib/source-browser.server', () => ({
  readAllCachedSourceCategories: (...args: unknown[]) =>
    mockReadAllCachedSourceCategories(...args),
}));

let NextRequest: typeof import('next/server').NextRequest;

const NORMAL_SITE = {
  key: 'normal1',
  name: '常规源',
  api: 'https://normal1.example.com/',
};
const NORMAL_SITE_2 = {
  key: 'normal2',
  name: '常规源2',
  api: 'https://normal2.example.com/',
};
const ADULT_SITE = {
  key: 'jp98.vip',
  name: '黄果',
  api: 'https://jp98.vip/api.php/provide/vod/',
};
const ADULT_SITE_2 = {
  key: 'adult2.example',
  name: '成人源2',
  api: 'https://adult2.example/api.php/provide/vod/',
};

describe('GET /api/search 源分组与隔离', () => {
  let GET: typeof import('./route').GET;

  beforeAll(async () => {
    ({ NextRequest } = await import('next/server'));
    ({ GET } = await import('./route'));
  });

  beforeEach(() => {
    mockRequireUser.mockReset().mockResolvedValue({
      authInfo: { username: 'alice', timestamp: Date.now() },
    });
    mockEnsureUserAccessOrResponse.mockReset().mockResolvedValue({
      user: { username: 'alice' },
    });
    mockGetAvailableApiSites
      .mockReset()
      .mockResolvedValue([NORMAL_SITE, NORMAL_SITE_2]);
    mockGetGuestSources.mockReset().mockResolvedValue([NORMAL_SITE]);
    mockSiteTimeout.mockReset().mockImplementation((_key, base) => base);
    mockShouldSkipSiteSearch.mockReset().mockReturnValue({
      skip: false,
      shouldBackgroundProbe: false,
      state: 'closed',
    });
    mockProbeSiteSearchHealth.mockReset().mockResolvedValue(true);
    mockGetAdultApiSites.mockReset().mockResolvedValue([ADULT_SITE]);
    mockGetCacheTime.mockReset().mockResolvedValue(300);
    mockGetConfig.mockReset().mockResolvedValue({
      SiteConfig: { DisableYellowFilter: false },
      SourceConfig: [
        { ...NORMAL_SITE, disabled: false },
        { ...NORMAL_SITE_2, disabled: false },
        { ...ADULT_SITE, disabled: false, adult: true },
      ],
    });
    mockSearchFromApi.mockReset().mockResolvedValue([]);
    mockReadAllCachedSourceCategories.mockReset().mockResolvedValue(new Map());
  });

  const makeRequest = (query: string) =>
    new NextRequest(`http://localhost/api/search?${query}`);

  it('流式和普通搜索都按慢源历史收紧超时', async () => {
    const { GET: streamSearch } = await import('./ws/route');
    mockGetAvailableApiSites.mockResolvedValue([NORMAL_SITE]);
    mockSiteTimeout.mockReturnValue(5000);
    await GET(makeRequest('q=测试'));
    await (await streamSearch(makeRequest('q=测试'))).text();
    expect(
      mockSearchFromApi.mock.calls.map((call) => call[2].timeoutMs),
    ).toEqual([5000, 5000]);
  });

  it('访客的资源列表和单源搜索使用同一范围，不可指定其他片源', async () => {
    const { GET: list } = await import('./resources/route');
    const { GET: single } = await import('./one/route');
    mockRequireUser.mockResolvedValue({ authInfo: null });
    const response = await list(makeRequest(''));
    await expect(response.json()).resolves.toEqual([NORMAL_SITE]);
    const denied = await single(makeRequest('q=测试&resourceId=normal2'));
    expect(denied.status).toBe(404);
    expect(mockSearchFromApi).not.toHaveBeenCalled();
    expect(mockGetAvailableApiSites).not.toHaveBeenCalled();
    expect(mockGetAdultApiSites).not.toHaveBeenCalled();
  });

  it('单源兼容接口只返回精确标题，不能通过分组参数扩大范围', async () => {
    const { GET: single } = await import('./one/route');
    mockSearchFromApi.mockResolvedValue([
      { title: '测试' },
      { title: '测试 2' },
    ]);
    const response = await single(
      makeRequest('q=测试&resourceId=normal1&group=adult'),
    );
    await expect(response.json()).resolves.toEqual({
      results: [{ title: '测试' }],
    });
    expect(mockGetAvailableApiSites).toHaveBeenCalledWith('alice');
    expect(mockGetAdultApiSites).not.toHaveBeenCalled();
  });

  it('流式搜索保留跳过源和失败源的进度，且每个源只检查一次', async () => {
    const { GET: streamSearch } = await import('./ws/route');
    mockShouldSkipSiteSearch.mockReturnValueOnce({
      skip: true,
      shouldBackgroundProbe: true,
    });
    mockSearchFromApi.mockRejectedValueOnce(new Error('源不可用'));
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    try {
      const response = await streamSearch(makeRequest('q=测试'));
      const events = (await response.text())
        .trim()
        .split('\n\n')
        .map((line) => JSON.parse(line.slice('data: '.length)));
      expect(events).toMatchObject([
        { type: 'start', totalSources: 2 },
        { type: 'source_result', source: NORMAL_SITE.key, results: [] },
        { type: 'source_error', source: NORMAL_SITE_2.key, error: '源不可用' },
        { type: 'complete', completedSources: 2, totalResults: 0 },
      ]);
      expect(mockShouldSkipSiteSearch).toHaveBeenCalledTimes(2);
      expect(mockProbeSiteSearchHealth).toHaveBeenCalledTimes(1);
      expect(mockSearchFromApi).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('never searches regular sources when forSource is an adult source like jp98.vip', async () => {
    const response = await GET(
      makeRequest(
        'q=%E3%80%8A%E8%A3%99%E4%B8%8B%E4%B9%8B%E8%87%A3%EF%BC%9A%E9%80%83%E5%87%BA%E9%AD%94%E7%AA%9F%E3%80%8B&forSource=jp98.vip',
      ),
    );

    expect(response.status).toBe(200);
    expect(mockGetAvailableApiSites).not.toHaveBeenCalled();
    expect(mockGetAdultApiSites).toHaveBeenCalledWith('alice');
    expect(mockSearchFromApi).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual({ results: [] });
  });

  it('searches only other adult sources and preserves yellow-tagged results for group=adult', async () => {
    mockGetAdultApiSites.mockResolvedValue([ADULT_SITE, ADULT_SITE_2]);
    mockSearchFromApi.mockResolvedValue([
      {
        id: 'a2',
        title: '测试剧集',
        poster: '',
        episodes: ['https://adult2.example/1.m3u8'],
        episodes_titles: [],
        source: ADULT_SITE_2.key,
        source_name: ADULT_SITE_2.name,
        year: '2026',
        type_name: '伦理片',
      },
    ]);

    const response = await GET(
      makeRequest('q=测试剧集&group=adult&forSource=jp98.vip'),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mockGetAvailableApiSites).not.toHaveBeenCalled();
    expect(mockSearchFromApi).toHaveBeenCalledTimes(1);
    expect(mockSearchFromApi).toHaveBeenCalledWith(ADULT_SITE_2, '测试剧集', {
      signal: expect.anything(),
    });
    const json = await response.json();
    expect(json.results).toHaveLength(1);
    expect(json.results[0]).toMatchObject({
      source: ADULT_SITE_2.key,
      adult: true,
    });
  });

  it('excludes forSource from regular source search when forSource is a regular source', async () => {
    mockSearchFromApi.mockResolvedValue([
      {
        id: 'n2',
        title: '南部档案',
        poster: '',
        episodes: ['https://normal2.example.com/1.m3u8'],
        episodes_titles: [],
        source: NORMAL_SITE_2.key,
        source_name: NORMAL_SITE_2.name,
        year: '2026',
      },
    ]);

    const response = await GET(makeRequest('q=南部档案&forSource=normal1'));

    expect(response.status).toBe(200);
    expect(mockGetAdultApiSites).not.toHaveBeenCalled();
    expect(mockSearchFromApi).toHaveBeenCalledTimes(1);
    expect(mockSearchFromApi).toHaveBeenCalledWith(NORMAL_SITE_2, '南部档案', {
      signal: expect.anything(),
    });
  });

  it('skips half-open sites without waiting and triggers background health probe', async () => {
    mockShouldSkipSiteSearch.mockImplementation((key: string) =>
      key === NORMAL_SITE.key
        ? { skip: true, shouldBackgroundProbe: true, state: 'half_open' }
        : { skip: false, shouldBackgroundProbe: false, state: 'closed' },
    );
    mockSearchFromApi.mockResolvedValue([
      {
        id: 'n2',
        title: '后会友期',
        poster: '',
        episodes: ['https://normal2.example.com/1.m3u8'],
        episodes_titles: [],
        source: NORMAL_SITE_2.key,
        source_name: NORMAL_SITE_2.name,
        year: '2026',
      },
    ]);

    const response = await GET(makeRequest('q=后会友期'));
    expect(response.status).toBe(200);
    expect(mockProbeSiteSearchHealth).toHaveBeenCalledTimes(1);
    expect(mockProbeSiteSearchHealth).toHaveBeenCalledWith(NORMAL_SITE);
    expect(mockSearchFromApi).toHaveBeenCalledTimes(1);
    expect(mockSearchFromApi).toHaveBeenCalledWith(NORMAL_SITE_2, '后会友期', {
      signal: expect.anything(),
    });
  });

  it('mode=exact limits downstream to 1 page and filters unrelated results on server', async () => {
    mockGetAvailableApiSites.mockResolvedValue([NORMAL_SITE]);
    mockSearchFromApi.mockResolvedValue([
      {
        id: 'match-1',
        title: '现在就出发第四季',
        poster: '',
        episodes: ['https://normal1.example.com/1.m3u8'],
        episodes_titles: ['第1期'],
        source: NORMAL_SITE.key,
        source_name: NORMAL_SITE.name,
        year: '2026',
      },
      {
        id: 'junk-1',
        title: '现在就出发 第一季',
        poster: '',
        episodes: ['https://normal1.example.com/old.m3u8'],
        episodes_titles: ['第1期'],
        source: NORMAL_SITE.key,
        source_name: NORMAL_SITE.name,
        year: '2023',
      },
      {
        id: 'junk-2',
        title: '完全无关综艺',
        poster: '',
        episodes: ['https://normal1.example.com/other.m3u8'],
        episodes_titles: ['第1期'],
        source: NORMAL_SITE.key,
        source_name: NORMAL_SITE.name,
        year: '2026',
      },
    ]);

    const response = await GET(
      makeRequest(
        'q=%E7%8E%B0%E5%9C%A8%E5%B0%B1%E5%87%BA%E5%8F%91%20%E7%AC%AC%E5%9B%9B%E5%AD%A3&mode=exact&title=%E7%8E%B0%E5%9C%A8%E5%B0%B1%E5%87%BA%E5%8F%91%20%E7%AC%AC%E5%9B%9B%E5%AD%A3&year=2026',
      ),
    );

    expect(response.status).toBe(200);
    expect(mockSearchFromApi).toHaveBeenCalledWith(
      NORMAL_SITE,
      '现在就出发 第四季',
      { maxPages: 1, signal: expect.anything() },
    );
    const json = await response.json();
    expect(json.results.map((r: { id: string }) => r.id)).toEqual(['match-1']);
  });

  it('prioritizes verified category sources for dispatch and result ordering', async () => {
    mockReadAllCachedSourceCategories.mockResolvedValue(
      new Map([
        [
          NORMAL_SITE.key,
          {
            categories: [],
            freshUntil: Date.now() + 86400_000,
            consecutiveFailures: 3,
            skipProbeUntil: Date.now() + 86400_000,
          },
        ],
        [
          NORMAL_SITE_2.key,
          {
            categories: [{ type_id: 1, type_name: '电影' }],
            freshUntil: Date.now() + 3600_000,
            consecutiveFailures: 0,
            skipProbeUntil: 0,
          },
        ],
      ]),
    );
    mockSearchFromApi.mockImplementation(
      async (site: { key: string; name: string }) => {
        if (site.key === NORMAL_SITE_2.key) {
          await new Promise((r) => setTimeout(r, 15));
        }
        return [
          {
            id: `${site.key}-1`,
            title: '优质片',
            poster: '',
            episodes: [`https://${site.key}.example/1.m3u8`],
            episodes_titles: [],
            source: site.key,
            source_name: site.name,
            year: '2026',
          },
        ];
      },
    );

    const response = await GET(makeRequest('q=优质片'));
    expect(response.status).toBe(200);
    // 优质源 NORMAL_SITE_2 先被派发搜索
    expect(mockSearchFromApi.mock.calls[0][0]).toEqual(NORMAL_SITE_2);
    expect(mockSearchFromApi.mock.calls[1][0]).toEqual(NORMAL_SITE);
    // 即使低分源返回更快，聚合结果仍将优质源排在前面
    const json = await response.json();
    expect(json.results.map((r: { source: string }) => r.source)).toEqual([
      NORMAL_SITE_2.key,
      NORMAL_SITE.key,
    ]);
  });

  it('mode=fast caps sites, skips variants/extra pages, and returns early once enough sources hit', async () => {
    const manySites = Array.from({ length: 12 }, (_, idx) => ({
      key: `site-${idx + 1}`,
      name: `片源${idx + 1}`,
      api: `https://site-${idx + 1}.example.com/`,
    }));
    mockGetAvailableApiSites.mockResolvedValue(manySites);

    const slowResolvers: Array<(value: unknown[]) => void> = [];
    mockSearchFromApi.mockImplementation(
      (site: { key: string; name: string }) => {
        if (site.key === 'site-1' || site.key === 'site-2') {
          return Promise.resolve([
            {
              id: `${site.key}-1`,
              title: '三体',
              poster: '',
              episodes: [`https://${site.key}.example.com/1.m3u8`],
              episodes_titles: [],
              source: site.key,
              source_name: site.name,
              year: '2023',
            },
          ]);
        }
        return new Promise((resolve) => {
          slowResolvers.push(resolve);
        });
      },
    );

    const response = await GET(makeRequest('q=三体&mode=fast'));
    expect(response.status).toBe(200);
    // 最多只向排序靠前的 8 个源发起请求
    expect(mockSearchFromApi).toHaveBeenCalledTimes(8);
    expect(mockSearchFromApi).toHaveBeenCalledWith(manySites[0], '三体', {
      signal: expect.anything(),
      fast: true,
      timeoutMs: 2500,
      maxPages: 1,
      skipVariants: true,
    });
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=15');

    const json = await response.json();
    expect(json.results.map((r: { source: string }) => r.source)).toEqual([
      'site-1',
      'site-2',
    ]);

    // 清理挂起中的慢源 Promise，避免 Jest open handles 告警
    slowResolvers.forEach((resolve) => resolve([]));
  });
});

export {};
