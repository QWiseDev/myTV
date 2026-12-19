/**
 * @jest-environment node
 */

const mockGetGuestSources = jest.fn();
const mockReadCachedSourceCategories = jest.fn();
const mockFetchSourceVideoList = jest.fn();
const mockDbGetCache = jest.fn();
const mockDbSetCache = jest.fn();

jest.mock('@/lib/guest-source', () => ({
  getGuestSources: (...args: unknown[]) => mockGetGuestSources(...args),
}));

jest.mock('@/lib/source-browser.server', () => ({
  getBrowsableCategories: async (sites: { key: string }[]) =>
    new Map(
      await Promise.all(
        sites.map(
          async (site) =>
            [site.key, await mockReadCachedSourceCategories(site)] as const,
        ),
      ),
    ),
  fetchSourceVideoList: (...args: unknown[]) =>
    mockFetchSourceVideoList(...args),
}));

jest.mock('@/lib/db', () => ({
  db: {
    getCache: (...args: unknown[]) => mockDbGetCache(...args),
    setCache: (...args: unknown[]) => mockDbSetCache(...args),
  },
}));

const GUEST_SITES = [
  { key: 'mtzy.me', name: '奶茶', api: 'https://mtzy.me/api.php/provide/vod/' },
  {
    key: 'iqiyizyapi.com',
    name: '爱奇艺',
    api: 'https://iqiyizyapi.com/api.php/provide/vod/',
  },
];
const BFZY_SITE = {
  key: 'bfzy.tv',
  name: '暴风',
  api: 'https://bfzy.tv/api.php/provide/vod/',
};

describe('guest-home.server 多源聚合', () => {
  let getServerInitialGuestHomeData: typeof import('./guest-home.server').getServerInitialGuestHomeData;
  let aggregateGuestHomeRows: typeof import('./guest-home.server').aggregateGuestHomeRows;
  let readCachedGuestHomeRows: typeof import('./guest-home.server').readCachedGuestHomeRows;
  let getGuestHomeAggregatedRows: typeof import('./guest-home.server').getGuestHomeAggregatedRows;

  beforeAll(async () => {
    ({
      getServerInitialGuestHomeData,
      aggregateGuestHomeRows,
      readCachedGuestHomeRows,
      getGuestHomeAggregatedRows,
    } = await import('./guest-home.server'));
  });

  beforeEach(() => {
    mockGetGuestSources.mockReset();
    mockReadCachedSourceCategories.mockReset();
    mockFetchSourceVideoList.mockReset();
    mockDbGetCache.mockReset();
    mockDbSetCache.mockReset();
    mockDbGetCache.mockResolvedValue(null);
    mockDbSetCache.mockResolvedValue(undefined);
    mockGetGuestSources.mockResolvedValue(GUEST_SITES);
    mockReadCachedSourceCategories.mockImplementation(
      async (source: { key: string }) => ({
        categories:
          source.key === 'mtzy.me'
            ? [
                { type_id: 1, type_name: '电影' },
                { type_id: 2, type_name: '连续剧' },
              ]
            : [
                { type_id: 6, type_name: '动作片' },
                { type_id: 7, type_name: '综艺' },
              ],
        freshUntil: Date.now() + 3600_000,
        consecutiveFailures: 0,
        skipProbeUntil: 0,
      }),
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const videoItem = (id: string, title: string, updatedAt?: string) => ({
    id,
    title,
    poster: '',
    year: '2026',
    type_name: '电影',
    remarks: 'HD',
    ...(updatedAt ? { updatedAt } : {}),
  });

  it('聚合缓存命中时 SSR 直出全部分类行且零回源', async () => {
    const cachedRows = [
      {
        typeId: '1',
        typeName: '电影',
        items: [
          {
            ...videoItem('a', '缓存影片', '2026-11-28 10:00:00'),
            sourceKey: 'mtzy.me',
            sourceName: '奶茶',
          },
        ],
      },
    ];
    mockDbGetCache.mockResolvedValue({
      rows: cachedRows,
      freshUntil: Date.now() + 3600_000,
    });

    const data = await getServerInitialGuestHomeData();

    expect(data).toEqual({
      sources: GUEST_SITES.map((s) => ({
        key: s.key,
        name: s.name,
        api: s.api,
      })),
      categoryRows: cachedRows,
    });
    expect(mockFetchSourceVideoList).not.toHaveBeenCalled();
  });

  it('缓存 miss 时现场聚合：逐源挑组拉列表，跨源合并去重并标注来源', async () => {
    // mtzy「电影」组代表分类 1 第 1 页
    mockFetchSourceVideoList.mockImplementation(
      async (_source: unknown, typeId: string) => {
        if (typeId === '1') {
          return {
            items: [
              videoItem('m1', '跨源同片', '2026-11-27 10:00:00'),
              videoItem('m2', '仅奶茶独占', '2026-11-20 10:00:00'),
              videoItem('m3', '奶茶填充一'),
              videoItem('m4', '奶茶填充二'),
              videoItem('m5', '奶茶填充三'),
              videoItem('m6', '奶茶填充四'),
            ],
            meta: { page: 1, pagecount: 1, total: 6, limit: 20 },
          };
        }
        // iqiyizyapi「电影」组：主分类「电影」缺失 → 组内替补「动作片」(type_id 6)
        if (typeId === '6') {
          return {
            items: [
              videoItem('q1', '跨源同片', '2026-11-28 09:00:00'),
              videoItem('q2', '仅爱奇艺独占', '2026-11-26 10:00:00'),
              videoItem('q3', '爱奇艺填充一'),
              videoItem('q4', '爱奇艺填充二'),
              videoItem('q5', '爱奇艺填充三'),
              videoItem('q6', '爱奇艺填充四'),
            ],
            meta: { page: 1, pagecount: 1, total: 6, limit: 20 },
          };
        }
        // 连续剧/综艺组候选（条数过少视为空壳被过滤）
        return {
          items: [videoItem('x', '占位')],
          meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
        };
      },
    );

    const rows = await aggregateGuestHomeRows();

    const movieRow = rows.find((r) => r.typeName === '电影');
    expect(movieRow).toBeDefined();
    // 跨源同片保留 updatedAt 更新的爱奇艺条目；有时间的按最新降序，无时间的保上游序殿后
    expect(movieRow?.items.map((i) => i.id)).toEqual([
      'q1',
      'q2',
      'm2',
      'm3',
      'm4',
      'm5',
      'm6',
      'q3',
      'q4',
      'q5',
    ]);
    expect(movieRow?.items[0].sourceKey).toBe('iqiyizyapi.com');
    expect(movieRow?.items[0].sourceName).toBe('爱奇艺');
    // 「更多」链接指向首个提供内容的源（mtzy）的分类
    expect(movieRow?.typeId).toBe('1');

    // 聚合结果已写入 Redis 缓存
    expect(mockDbSetCache).toHaveBeenCalledWith(
      'guest-home-rows',
      expect.objectContaining({ rows: rows, freshUntil: expect.any(Number) }),
      expect.any(Number),
    );
  });

  it('getGuestHomeAggregatedRows 优先读缓存，miss 时聚合回写', async () => {
    mockDbGetCache.mockResolvedValueOnce({
      rows: [
        {
          typeId: '1',
          typeName: '综艺',
          items: [videoItem('c1', '缓存综艺')],
        },
      ],
      freshUntil: Date.now() + 3600_000,
    });

    const fromCache = await getGuestHomeAggregatedRows();
    expect(fromCache.rows).toHaveLength(1);
    expect(mockFetchSourceVideoList).not.toHaveBeenCalled();

    // miss：现场聚合
    mockDbGetCache.mockResolvedValueOnce(null);
    mockFetchSourceVideoList.mockResolvedValue({
      items: Array.from({ length: 8 }).map((_, i) =>
        videoItem(`v-${i + 1}`, `影片${i + 1}`),
      ),
      meta: { page: 1, pagecount: 1, total: 8, limit: 20 },
    });
    const aggregated = await getGuestHomeAggregatedRows();
    expect(aggregated.rows.length).toBeGreaterThan(0);
    expect(mockDbSetCache).toHaveBeenCalled();
  });

  it('readCachedGuestHomeRows 对损坏缓存返回 null', async () => {
    mockDbGetCache.mockResolvedValue({ unexpected: true });
    await expect(readCachedGuestHomeRows()).resolves.toBeNull();
    mockDbGetCache.mockResolvedValue(null);
    await expect(readCachedGuestHomeRows()).resolves.toBeNull();
  });

  it('访客源不可用时 SSR 返回 undefined', async () => {
    mockGetGuestSources.mockResolvedValue([]);

    await expect(getServerInitialGuestHomeData()).resolves.toBeUndefined();
    expect(mockReadCachedSourceCategories).not.toHaveBeenCalled();
  });

  it('访客模式关闭（访客源为空）时聚合直接返回空行，不回源也不写缓存', async () => {
    mockGetGuestSources.mockResolvedValue([]);

    await expect(aggregateGuestHomeRows()).resolves.toEqual([]);
    expect(mockReadCachedSourceCategories).not.toHaveBeenCalled();
    expect(mockFetchSourceVideoList).not.toHaveBeenCalled();
    expect(mockDbSetCache).not.toHaveBeenCalled();
  });

  it('聚合缓存读取停滞时按软超时返回，不阻塞 SSR', async () => {
    jest.useFakeTimers();
    mockDbGetCache.mockReturnValue(new Promise(() => undefined));

    const pending = getServerInitialGuestHomeData();
    // 排空微任务让内层 withSoftDeadline 注册定时器（fake timers 不 mock 微任务）
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
    jest.advanceTimersByTime(3000);

    await expect(pending).resolves.toEqual({
      sources: GUEST_SITES.map((s) => ({
        key: s.key,
        name: s.name,
        api: s.api,
      })),
    });
  });

  it('第三方访客源（暴风）分类为空时被跳过，不影响其余源聚合', async () => {
    mockGetGuestSources.mockResolvedValue([...GUEST_SITES, BFZY_SITE]);
    mockReadCachedSourceCategories.mockImplementation(
      async (source: { key: string }) => ({
        categories:
          source.key === 'bfzy.tv' ? [] : [{ type_id: 1, type_name: '电影' }],
        freshUntil: Date.now() + 3600_000,
        consecutiveFailures: 0,
        skipProbeUntil: 0,
      }),
    );
    mockFetchSourceVideoList.mockImplementation(
      async (_s: unknown, typeId: string) => {
        if (typeId === '1') {
          return {
            items: Array.from({ length: 8 }).map((_, i) =>
              videoItem(`m-${i + 1}`, `电影${i + 1}`),
            ),
            meta: { page: 1, pagecount: 1, total: 8, limit: 20 },
          };
        }
        return {
          items: [videoItem('x', '占位')],
          meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
        };
      },
    );

    const rows = await aggregateGuestHomeRows();
    const movieRow = rows.find((r) => r.typeName === '电影');
    expect(movieRow?.items).toHaveLength(8);
    expect(movieRow?.items.every((i) => i.sourceKey === 'mtzy.me')).toBe(true);
  });

  it('单源独占分区同样按 GUEST_HOME_ROW_ITEM_LIMIT 裁剪为 10 条', async () => {
    mockGetGuestSources.mockResolvedValue([GUEST_SITES[0]]);
    mockReadCachedSourceCategories.mockResolvedValue({
      categories: [{ type_id: 2, type_name: '连续剧' }],
      freshUntil: Date.now() + 3600_000,
      consecutiveFailures: 0,
      skipProbeUntil: 0,
    });
    mockFetchSourceVideoList.mockResolvedValue({
      items: Array.from({ length: 16 }).map((_, i) =>
        videoItem(`tv-${i + 1}`, `连续剧${i + 1}`),
      ),
      meta: { page: 1, pagecount: 1, total: 16, limit: 20 },
    });

    const rows = await aggregateGuestHomeRows();
    const tvRow = rows.find((r) => r.typeName === '连续剧');
    expect(tvRow?.items).toHaveLength(10);
  });
});

export {};
