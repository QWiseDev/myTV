/**
 * @jest-environment node
 */

const mockDbGetCacheHashField = jest.fn();
const mockDbSetCacheHashField = jest.fn();
const mockDbGetCacheHash = jest.fn();
const mockDbDeleteCacheHashField = jest.fn();
const mockPruneListCache = jest.fn();
const mockClearCacheByPrefix = jest.fn();

jest.mock('@/lib/db', () => ({
  db: {
    getCacheHashField: (...args: unknown[]) => mockDbGetCacheHashField(...args),
    setCacheHashField: (...args: unknown[]) => mockDbSetCacheHashField(...args),
    getCacheHash: (...args: unknown[]) => mockDbGetCacheHash(...args),
    deleteCacheHashField: (...args: unknown[]) =>
      mockDbDeleteCacheHashField(...args),
    pruneListCache: (...args: unknown[]) => mockPruneListCache(...args),
    clearCacheByPrefix: (...args: unknown[]) => mockClearCacheByPrefix(...args),
  },
}));

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function flushMicrotasks(ticks = 10) {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

describe('source-browser.server cache（Redis hash 聚合存储与定时核验）', () => {
  let clearSourceBrowserMemoryCache: typeof import('./source-browser.server').clearSourceBrowserMemoryCache;
  let fetchSourceVideoList: typeof import('./source-browser.server').fetchSourceVideoList;
  let warmSourceBrowserSources: typeof import('./source-browser.server').warmSourceBrowserSources;
  let probeSourceCapabilities: typeof import('./source-browser.server').probeSourceCapabilities;
  let readCachedSourceCategories: typeof import('./source-browser.server').readCachedSourceCategories;
  let readAllCachedSourceCategories: typeof import('./source-browser.server').readAllCachedSourceCategories;
  let CATEGORY_PROBE_COOLDOWN_MS: typeof import('./source-browser.server').CATEGORY_PROBE_COOLDOWN_MS;
  let originalFetch: typeof global.fetch;

  const CATEGORIES_KEY = 'source-browser:categories';
  const LISTS_KEY = 'source-browser:lists';

  const sampleSource = {
    key: 'test-site',
    name: '测试源',
    api: 'https://source.example/api.php/provide/vod/',
  };

  // Redis hash 仿真：按 `${hashKey}|${field}` 存取，如实还原服务端语义
  let hashStore: Map<string, unknown>;

  beforeAll(async () => {
    originalFetch = global.fetch;
    ({
      clearSourceBrowserMemoryCache,
      fetchSourceVideoList,
      warmSourceBrowserSources,
      probeSourceCapabilities,
      readCachedSourceCategories,
      readAllCachedSourceCategories,
      CATEGORY_PROBE_COOLDOWN_MS,
    } = await import('./source-browser.server'));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    clearSourceBrowserMemoryCache();
    global.fetch = jest.fn();
    hashStore = new Map();
    mockDbGetCacheHashField.mockImplementation(
      async (key: string, field: string) =>
        hashStore.get(`${key}|${field}`) ?? null,
    );
    mockDbSetCacheHashField.mockImplementation(
      async (key: string, field: string, data: unknown) => {
        hashStore.set(`${key}|${field}`, data);
      },
    );
    mockDbGetCacheHash.mockImplementation(async (key: string) => {
      const result: Record<string, unknown> = {};
      const prefix = `${key}|`;
      hashStore.forEach((v, k) => {
        if (k.startsWith(prefix)) {
          result[k.slice(prefix.length)] = v;
        }
      });
      return result;
    });
    mockDbDeleteCacheHashField.mockImplementation(
      async (key: string, field: string) => {
        hashStore.delete(`${key}|${field}`);
      },
    );
    mockClearCacheByPrefix.mockResolvedValue(0);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  const mockCmsSource = (options?: {
    classList?: unknown[];
    listItems?: unknown[];
    listOk?: boolean;
    listOkStatus?: number;
  }) => {
    const {
      classList = [{ type_id: 1, type_name: '电影' }],
      listItems = [{ vod_id: 'v1', vod_name: '影片', vod_pic: '' }],
      listOk = true,
      listOkStatus = 200,
    } = options ?? {};
    (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
      if (String(url).includes('ac=list')) {
        return { ok: true, json: async () => ({ class: classList }) };
      }
      return {
        ok: listOk,
        status: listOk ? 200 : listOkStatus,
        json: async () => ({ list: listItems }),
      };
    });
  };

  describe('readCachedSourceCategories / readAllCachedSourceCategories 纯缓存读', () => {
    it('命中 Redis 缓存返回分类与冷却元数据且绝不回源', async () => {
      const freshUntil = Date.now() + 60_000;
      hashStore.set(`${CATEGORIES_KEY}|test-site`, {
        data: [{ type_id: 1, type_name: '电影' }],
        freshUntil,
      });

      const result = await readCachedSourceCategories(sampleSource);

      expect(result).toEqual({
        categories: [{ type_id: 1, type_name: '电影' }],
        freshUntil,
        consecutiveFailures: 0,
        skipProbeUntil: 0,
      });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('兼容旧版无信封包装的 hash 数组数据', async () => {
      hashStore.set(`${CATEGORIES_KEY}|test-site`, [
        { type_id: 57, type_name: 'AI短剧' },
      ]);

      const result = await readCachedSourceCategories(sampleSource);

      expect(result.categories).toEqual([{ type_id: 57, type_name: 'AI短剧' }]);
      expect(result.freshUntil).toBeGreaterThan(Date.now());
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('缓存未命中返回空数组且不回源', async () => {
      const result = await readCachedSourceCategories(sampleSource);

      expect(result).toEqual({
        categories: [],
        freshUntil: 0,
        consecutiveFailures: 0,
        skipProbeUntil: 0,
      });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('readAllCachedSourceCategories 一次 HGETALL 批量返回全部源缓存', async () => {
      const now = Date.now();
      hashStore.set(`${CATEGORIES_KEY}|good`, {
        data: [{ type_id: 1, type_name: '电影' }],
        freshUntil: now + 3600_000,
      });
      hashStore.set(`${CATEGORIES_KEY}|bad`, {
        data: [],
        freshUntil: now + 86400_000,
        consecutiveFailures: 3,
        skipProbeUntil: now + 86400_000,
      });

      const all = await readAllCachedSourceCategories();

      expect(mockDbGetCacheHash).toHaveBeenCalledTimes(1);
      expect(all.get('good')?.categories).toEqual([
        { type_id: 1, type_name: '电影' },
      ]);
      expect(all.get('bad')).toEqual({
        categories: [],
        freshUntil: now + 86400_000,
        consecutiveFailures: 3,
        skipProbeUntil: now + 86400_000,
      });
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  it('并发冷启动合并探测，按需初始化不会触发全站清理', async () => {
    const { getBrowsableCategories } = await import('./source-browser.server');
    mockCmsSource();
    const results = await Promise.all([
      getBrowsableCategories([sampleSource]),
      getBrowsableCategories([sampleSource]),
    ]);
    for (const result of results)
      expect(result.get(sampleSource.key)?.categories).toHaveLength(1);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(mockClearCacheByPrefix).not.toHaveBeenCalled();
    expect(mockPruneListCache).not.toHaveBeenCalled();
  });

  it('后台读取异常时保留最近成功分类，正常空结果可以清空', async () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    hashStore.set(CATEGORIES_KEY + '|good', [
      { type_id: 1, type_name: '电影' },
    ]);
    await readAllCachedSourceCategories();
    clock.mockReturnValue(now + 61000);
    mockDbGetCacheHash.mockRejectedValueOnce(new Error('断线'));
    await readAllCachedSourceCategories();
    await flushMicrotasks();
    hashStore.clear();
    expect((await readAllCachedSourceCategories()).has('good')).toBe(true);
    await flushMicrotasks();
    expect((await readAllCachedSourceCategories()).size).toBe(0);
    expect(mockDbGetCacheHash).toHaveBeenCalledWith(CATEGORIES_KEY, true);
  });

  it('首屏列表写入失败仍保留分类并反馈写入异常', async () => {
    mockCmsSource();
    mockDbSetCacheHashField.mockRejectedValueOnce(new Error('列表写入失败'));
    await expect(
      probeSourceCapabilities([{ source: sampleSource }]),
    ).resolves.toMatchObject({ valid: 1, written: 1, listWriteFailed: 1 });
    expect(mockPruneListCache).not.toHaveBeenCalled();
  });

  it('分类写入失败单独计数并跳过清理', async () => {
    mockCmsSource({ classList: [] });
    mockDbSetCacheHashField.mockRejectedValueOnce(new Error('写入失败'));
    await expect(
      probeSourceCapabilities([{ source: sampleSource }]),
    ).resolves.toMatchObject({
      total: 1,
      invalid: 1,
      written: 0,
      writeFailed: 1,
    });
    expect(mockPruneListCache).not.toHaveBeenCalled();
  });

  describe('fetchSourceVideoList（列表 SWR 缓存）', () => {
    it('兼容旧列表，强制刷新绕过缓存且空结果不覆盖已有数据', async () => {
      const legacy = { items: [{ id: 'legacy' }], meta: {} };
      hashStore.set(`${LISTS_KEY}|test-site|1|1`, legacy);
      mockCmsSource({ listItems: [] });
      const [cached, forced] = await Promise.all([
        fetchSourceVideoList(sampleSource, '1', 1),
        fetchSourceVideoList(sampleSource, '1', 1, { forceRefresh: true }),
      ]);
      expect(cached).toEqual(legacy);
      expect(forced.items).toEqual([]);
      expect(mockDbGetCacheHashField).toHaveBeenCalledTimes(1);
      expect(mockDbSetCacheHashField).not.toHaveBeenCalled();
    });

    it('后台刷新失败进入冷却，过期数据继续可读', async () => {
      const data = { items: [{ id: 'old' }], meta: {} };
      hashStore.set(`${LISTS_KEY}|test-site|1|1`, { data, freshUntil: 1 });
      mockCmsSource({ listOk: false });
      expect(await fetchSourceVideoList(sampleSource, '1', 1)).toEqual(data);
      await flushMicrotasks();
      expect(await fetchSourceVideoList(sampleSource, '1', 1)).toEqual(data);
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('解析上游 vod_time 为 updatedAt 字段供最新排序使用', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({
          list: [
            {
              vod_id: 't-1',
              vod_name: '带时间影片',
              vod_pic: '',
              vod_year: '2026',
              vod_time: '2026-11-28 23:59:00',
              vod_remarks: '更新至02集',
            },
            { vod_id: 't-2', vod_name: '无时间影片', vod_pic: '' },
          ],
          page: 1,
          pagecount: 1,
          total: 2,
          limit: 20,
        }),
      });

      const result = await fetchSourceVideoList(sampleSource, '57', 1);

      expect(result.items).toEqual([
        expect.objectContaining({
          id: 't-1',
          updatedAt: '2026-11-28 23:59:00',
        }),
        expect.objectContaining({ id: 't-2' }),
      ]);
      expect(result.items[1]).not.toHaveProperty('updatedAt');
    });

    it('过期列表条目立即返回旧值并触发一次去重的后台刷新', async () => {
      hashStore.set(`${LISTS_KEY}|test-site|1|1`, {
        data: {
          items: [
            {
              id: 'old',
              title: '旧影片',
              poster: '',
              year: '2025',
              type_name: '电影',
              remarks: '',
            },
          ],
          meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
        },
        freshUntil: Date.now() - 1000,
      });

      const deferred = createDeferred<{
        ok: boolean;
        json: () => Promise<unknown>;
      }>();
      (global.fetch as jest.Mock).mockReturnValue(deferred.promise);

      const [first, second] = await Promise.all([
        fetchSourceVideoList(sampleSource, '1', 1),
        fetchSourceVideoList(sampleSource, '1', 1),
      ]);

      expect(first.items[0].id).toBe('old');
      expect(second.items[0].id).toBe('old');
      expect(mockDbGetCacheHashField).toHaveBeenCalledTimes(1);
      // 并发命中过期条目只触发一次后台刷新
      expect(global.fetch).toHaveBeenCalledTimes(1);

      deferred.resolve({
        ok: true,
        json: async () => ({
          list: [{ vod_id: 'fresh', vod_name: '新影片', vod_pic: '' }],
          page: 1,
          pagecount: 1,
          total: 1,
          limit: 20,
        }),
      });
      await flushMicrotasks();

      const third = await fetchSourceVideoList(sampleSource, '1', 1);
      expect(third.items[0].id).toBe('fresh');
    });
  });

  describe('probeSourceCapabilities 定时能力核验与连续失败 1 天冷却', () => {
    it('分类与首个分类列表均可用时写入正能力缓存（含 48h 整 key TTL）', async () => {
      mockCmsSource({
        classList: [
          { type_id: 1, type_name: '电影' },
          { type_id: 2, type_name: '剧集' },
        ],
      });

      await probeSourceCapabilities([{ source: sampleSource }]);

      expect(mockDbSetCacheHashField).toHaveBeenCalledWith(
        CATEGORIES_KEY,
        'test-site',
        expect.objectContaining({
          data: [
            { type_id: 1, type_name: '电影' },
            { type_id: 2, type_name: '剧集' },
          ],
        }),
        48 * 60 * 60,
      );
      const saved = hashStore.get(`${CATEGORIES_KEY}|test-site`) as Record<
        string,
        unknown
      >;
      expect(saved.consecutiveFailures).toBeUndefined();
      expect(saved.skipProbeUntil).toBeUndefined();
    });

    it('支持 type_id 为 0 的合法分类', async () => {
      mockCmsSource({
        classList: [{ type_id: 0, type_name: '推荐' }],
      });

      await probeSourceCapabilities([{ source: sampleSource }]);

      const result = await readCachedSourceCategories(sampleSource);
      expect(result.categories).toEqual([{ type_id: 0, type_name: '推荐' }]);
    });

    it('首分类为空壳但子分类有内容时仍判定为有效源，并把有内容的分类提到首位', async () => {
      const classList = [
        { type_id: 1, type_name: '电影' },
        { type_id: 2, type_name: '连续剧' },
        { type_id: 6, type_name: '动作片' },
      ];
      (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
        const raw = String(url);
        if (raw.includes('ac=list')) {
          return { ok: true, json: async () => ({ class: classList }) };
        }
        // 只有 t=6 有内容，其余一级聚合分类是空壳
        const hasContent = raw.includes('t=6');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            list: hasContent
              ? [{ vod_id: 'v1', vod_name: '影片', vod_pic: '' }]
              : [],
          }),
        };
      });

      await probeSourceCapabilities([{ source: sampleSource }]);

      const result = await readCachedSourceCategories(sampleSource);
      // 有效源（不清空），且命中的 t=6 被提到首位，保证默认分类与首屏有内容
      expect(result.categories).toEqual([
        { type_id: 6, type_name: '动作片' },
        { type_id: 1, type_name: '电影' },
        { type_id: 2, type_name: '连续剧' },
      ]);
      expect(result.consecutiveFailures).toBe(0);
    });

    it('连续 3 次无分类或首分类无内容后，进入 1 天免探测冷却期，期间不再回源', async () => {
      const baseNow = 1_760_000_000_000;
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(baseNow);
      mockCmsSource({ listItems: [] });

      // 第 1 次失败：consecutiveFailures = 1，不冷却
      await probeSourceCapabilities([{ source: sampleSource }]);
      let rec = await readCachedSourceCategories(sampleSource);
      expect(rec.categories).toEqual([]);
      expect(rec.consecutiveFailures).toBe(1);
      expect(rec.skipProbeUntil).toBe(0);
      expect(global.fetch).toHaveBeenCalledTimes(2); // ac=list + ac=videolist

      // 第 2 次失败：consecutiveFailures = 2，不冷却
      nowSpy.mockReturnValue(baseNow + 60 * 60_000);
      await probeSourceCapabilities([{ source: sampleSource }]);
      rec = await readCachedSourceCategories(sampleSource);
      expect(rec.consecutiveFailures).toBe(2);
      expect(rec.skipProbeUntil).toBe(0);
      expect(global.fetch).toHaveBeenCalledTimes(4);

      // 第 3 次失败：consecutiveFailures = 3，触发 1 天免探测冷却
      const thirdProbeAt = baseNow + 2 * 60 * 60_000;
      nowSpy.mockReturnValue(thirdProbeAt);
      await probeSourceCapabilities([{ source: sampleSource }]);
      rec = await readCachedSourceCategories(sampleSource);
      expect(rec.consecutiveFailures).toBe(3);
      expect(rec.skipProbeUntil).toBe(
        thirdProbeAt + CATEGORY_PROBE_COOLDOWN_MS,
      );
      expect(global.fetch).toHaveBeenCalledTimes(6);

      // 冷却期内（例如 12 小时后）再次跑定时任务：直接跳过，零回源！
      nowSpy.mockReturnValue(thirdProbeAt + 12 * 60 * 60_000);
      await probeSourceCapabilities([{ source: sampleSource }]);
      expect(global.fetch).toHaveBeenCalledTimes(6);

      // 超过 24 小时冷却到期后恢复探测；一旦恢复正常则清零失败计数并移除冷却
      nowSpy.mockReturnValue(thirdProbeAt + CATEGORY_PROBE_COOLDOWN_MS + 1000);
      mockCmsSource({
        classList: [{ type_id: 1, type_name: '电影' }],
        listItems: [{ vod_id: 'ok', vod_name: '恢复影片', vod_pic: '' }],
      });
      await probeSourceCapabilities([{ source: sampleSource }]);
      expect(global.fetch).toHaveBeenCalledTimes(8);
      rec = await readCachedSourceCategories(sampleSource);
      expect(rec.categories).toEqual([{ type_id: 1, type_name: '电影' }]);
      expect(rec.consecutiveFailures).toBe(0);
      expect(rec.skipProbeUntil).toBe(0);
    });

    it('ignoreCooldown=true 时可强制重测冷却中的源', async () => {
      const now = 1_760_000_000_000;
      jest.spyOn(Date, 'now').mockReturnValue(now);
      hashStore.set(`${CATEGORIES_KEY}|test-site`, {
        data: [],
        freshUntil: now + CATEGORY_PROBE_COOLDOWN_MS,
        consecutiveFailures: 3,
        skipProbeUntil: now + CATEGORY_PROBE_COOLDOWN_MS,
      });
      mockCmsSource();

      await probeSourceCapabilities([{ source: sampleSource }], {
        ignoreCooldown: true,
      });

      expect(global.fetch).toHaveBeenCalledTimes(2);
      const rec = await readCachedSourceCategories(sampleSource);
      expect(rec.categories).toEqual([{ type_id: 1, type_name: '电影' }]);
      expect(rec.consecutiveFailures).toBe(0);
      expect(rec.skipProbeUntil).toBe(0);
    });

    it('分类请求失败的源累计失败次数并写入负缓存', async () => {
      (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
        if (String(url).includes('ac=list')) {
          return { ok: false, status: 500, json: async () => ({}) };
        }
        return { ok: true, json: async () => ({ list: [] }) };
      });

      await probeSourceCapabilities([{ source: sampleSource }]);

      const rec = await readCachedSourceCategories(sampleSource);
      expect(rec.categories).toEqual([]);
      expect(rec.consecutiveFailures).toBe(1);
    });

    it('核验后清理孤儿源 field、过期列表 field 与旧版 string key（含 tvbox:cats）', async () => {
      mockCmsSource();
      hashStore.set(`${CATEGORIES_KEY}|orphan-src`, {
        data: [{ type_id: 1, type_name: '电影' }],
        freshUntil: Date.now(),
      });
      mockClearCacheByPrefix.mockRejectedValueOnce(new Error('清理失败'));

      await probeSourceCapabilities([{ source: sampleSource }]);

      expect(mockDbDeleteCacheHashField).toHaveBeenCalledWith(
        CATEGORIES_KEY,
        'orphan-src',
      );
      expect(mockPruneListCache).toHaveBeenCalledWith(
        LISTS_KEY,
        ['test-site'],
        expect.any(Number),
      );
      expect(mockDbGetCacheHash.mock.calls).toEqual([[CATEGORIES_KEY, true]]);
      expect(mockClearCacheByPrefix).toHaveBeenCalledWith('source-browser-');
      expect(mockClearCacheByPrefix).toHaveBeenCalledWith('tvbox:cats:');
    });
  });

  describe('warmSourceBrowserSources（复用定时任务分类缓存预热首屏列表）', () => {
    it('直接读取已缓存分类并预热默认分类与最多 maxWarmCategories 个分类，不回源拉分类', async () => {
      const adultSource = {
        key: 'jp98.vip',
        name: '黄果',
        api: 'https://jp98.vip/api.php/provide/vod/',
      };
      const guestSource = {
        key: 'iqiyizyapi.com',
        name: '爱奇艺',
        api: 'https://iqiyizyapi.com/api.php/provide/vod/',
      };

      const freshUntil = Date.now() + 3600_000;
      hashStore.set(`${CATEGORIES_KEY}|jp98.vip`, {
        data: [
          { type_id: 20, type_name: '国产' },
          { type_id: 57, type_name: 'AI短剧' },
        ],
        freshUntil,
      });
      hashStore.set(`${CATEGORIES_KEY}|iqiyizyapi.com`, {
        data: [
          { type_id: 1, type_name: '电影' },
          { type_id: 2, type_name: '连续剧' },
          { type_id: 3, type_name: '综艺' },
        ],
        freshUntil,
      });

      const requestedUrls: string[] = [];
      (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
        requestedUrls.push(String(url));
        return {
          ok: true,
          json: async () => ({
            list: [{ vod_id: 'v1', vod_name: '测试片', vod_pic: '' }],
          }),
        };
      });

      await warmSourceBrowserSources([
        { source: adultSource, isAdult: true },
        { source: guestSource, isAdult: false, maxWarmCategories: 2 },
      ]);

      // 绝不再拉 ac=list，仅预热首屏列表
      expect(requestedUrls.some((u) => u.includes('ac=list'))).toBe(false);
      expect(requestedUrls).toEqual(
        expect.arrayContaining([
          'https://jp98.vip/api.php/provide/vod/?ac=videolist&t=57&pg=1',
          'https://iqiyizyapi.com/api.php/provide/vod/?ac=videolist&t=1&pg=1',
          'https://iqiyizyapi.com/api.php/provide/vod/?ac=videolist&t=2&pg=1',
        ]),
      );
      expect(requestedUrls).toHaveLength(3);
    });
  });
});

export {};
