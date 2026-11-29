/**
 * @jest-environment node
 */

const mockDbGetCacheHashField = jest.fn();
const mockDbSetCacheHashField = jest.fn();
const mockDbGetCacheHash = jest.fn();
const mockDbDeleteCacheHashField = jest.fn();
const mockDbKeys = jest.fn();
const mockDbDeleteCache = jest.fn();

jest.mock('@/lib/db', () => ({
  db: {
    getCacheHashField: (...args: unknown[]) => mockDbGetCacheHashField(...args),
    setCacheHashField: (...args: unknown[]) => mockDbSetCacheHashField(...args),
    getCacheHash: (...args: unknown[]) => mockDbGetCacheHash(...args),
    deleteCacheHashField: (...args: unknown[]) =>
      mockDbDeleteCacheHashField(...args),
    keys: (...args: unknown[]) => mockDbKeys(...args),
    deleteCache: (...args: unknown[]) => mockDbDeleteCache(...args),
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

describe('source-browser.server cache（Redis hash 聚合存储）', () => {
  let clearSourceBrowserMemoryCache: typeof import('./source-browser.server').clearSourceBrowserMemoryCache;
  let fetchSourceCategories: typeof import('./source-browser.server').fetchSourceCategories;
  let fetchSourceVideoList: typeof import('./source-browser.server').fetchSourceVideoList;
  let warmSourceBrowserSources: typeof import('./source-browser.server').warmSourceBrowserSources;
  let probeSourceCategories: typeof import('./source-browser.server').probeSourceCategories;
  let probeSourceCapabilities: typeof import('./source-browser.server').probeSourceCapabilities;
  let readCachedSourceCategories: typeof import('./source-browser.server').readCachedSourceCategories;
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
      fetchSourceCategories,
      fetchSourceVideoList,
      warmSourceBrowserSources,
      probeSourceCategories,
      probeSourceCapabilities,
      readCachedSourceCategories,
    } = await import('./source-browser.server'));
  });

  beforeEach(() => {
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
    mockDbKeys.mockResolvedValue([]);
    mockDbDeleteCache.mockResolvedValue(undefined);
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

  describe('fetchSourceCategories / fetchSourceVideoList', () => {
    it('分类缓存写入 Redis hash 后，重复读取不再回源', async () => {
      mockCmsSource();

      const first = await fetchSourceCategories(sampleSource);
      const second = await fetchSourceCategories(sampleSource);

      expect(first).toEqual([{ type_id: 1, type_name: '电影' }]);
      expect(second).toEqual(first);
      // 全量核验 = ac=list + 首分类 ac=videolist 两跳；第二次读取零回源
      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(mockDbSetCacheHashField).toHaveBeenCalledWith(
        CATEGORIES_KEY,
        'test-site',
        expect.objectContaining({
          data: [{ type_id: 1, type_name: '电影' }],
        }),
        6 * 60 * 60,
      );
    });

    it('兼容旧版无信封包装的 hash 数据，视为新鲜命中', async () => {
      hashStore.set(`${CATEGORIES_KEY}|test-site`, [
        { type_id: 57, type_name: 'AI短剧' },
      ]);

      const result = await fetchSourceCategories(sampleSource);

      expect(result).toEqual([{ type_id: 57, type_name: 'AI短剧' }]);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('过期条目立即返回旧值并触发一次去重的后台刷新', async () => {
      const staleList = {
        items: [
          {
            id: 'old-1',
            title: '旧缓存影片',
            poster: 'https://img.example/old.jpg',
            year: '2025',
            type_name: 'AI短剧',
            remarks: '更新至01集',
          },
        ],
        meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
      };
      hashStore.set(`${LISTS_KEY}|test-site|57|1`, {
        data: staleList,
        freshUntil: Date.now() - 1000,
      });

      const deferred = createDeferred<{
        ok: boolean;
        json: () => Promise<unknown>;
      }>();
      (global.fetch as jest.Mock).mockReturnValue(deferred.promise);

      const first = await fetchSourceVideoList(sampleSource, '57', 1);
      const second = await fetchSourceVideoList(sampleSource, '57', 1);

      expect(first).toEqual(staleList);
      expect(second).toEqual(staleList);
      await flushMicrotasks();
      expect(global.fetch).toHaveBeenCalledTimes(1);

      deferred.resolve({
        ok: true,
        json: async () => ({
          list: [
            {
              vod_id: 'new-1',
              vod_name: '新影片',
              vod_pic: 'https://img.example/new.jpg',
              vod_year: '2026',
              type_name: 'AI短剧',
              vod_remarks: '更新至02集',
            },
          ],
          page: 1,
          pagecount: 3,
          total: 50,
          limit: 20,
        }),
      });
      await flushMicrotasks();

      // 后台刷新已把新结果写回 Redis，下次读取直接命中
      const third = await fetchSourceVideoList(sampleSource, '57', 1);
      expect(third.items[0].id).toBe('new-1');
      expect(mockDbSetCacheHashField).toHaveBeenCalledWith(
        LISTS_KEY,
        'test-site|57|1',
        expect.objectContaining({
          data: expect.objectContaining({
            items: [expect.objectContaining({ id: 'new-1', title: '新影片' })],
          }),
        }),
        6 * 60 * 60,
      );
    });

    it('过期条目后台刷新遇到上游失败时，负缓存为无能力并自愈停止回源', async () => {
      hashStore.set(`${CATEGORIES_KEY}|test-site`, {
        data: [{ type_id: 57, type_name: 'AI短剧' }],
        freshUntil: Date.now() - 1000,
      });

      (global.fetch as jest.Mock).mockRejectedValue(new Error('upstream down'));

      // 首次命中过期条目，立即返回旧值并触发后台刷新
      const first = await fetchSourceCategories(sampleSource);
      expect(first).toEqual([{ type_id: 57, type_name: 'AI短剧' }]);
      await flushMicrotasks();
      // 后台刷新上游失败 → 核验 loader 写入空数组负缓存
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(hashStore.get(`${CATEGORIES_KEY}|test-site`)).toEqual(
        expect.objectContaining({ data: [] }),
      );

      // 后续读取命中负缓存，不再回源
      const second = await fetchSourceCategories(sampleSource);
      expect(second).toEqual([]);
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('warmSourceBrowserSources', () => {
    it('刷新分类、首个分类能力核验列表与默认分类首屏', async () => {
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

      (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
        if (url.includes('jp98.vip') && url.includes('ac=list')) {
          return {
            ok: true,
            json: async () => ({
              class: [
                { type_id: 20, type_name: '国产' },
                { type_id: 57, type_name: 'AI短剧' },
              ],
            }),
          };
        }
        if (
          url.includes('jp98.vip') &&
          url.includes('ac=videolist') &&
          url.includes('t=20')
        ) {
          // 首个分类（国产）能力核验
          return {
            ok: true,
            json: async () => ({
              list: [{ vod_id: 'n1', vod_name: '国产片', vod_pic: '' }],
            }),
          };
        }
        if (
          url.includes('jp98.vip') &&
          url.includes('ac=videolist&t=57&pg=1')
        ) {
          return {
            ok: true,
            json: async () => ({
              list: [{ vod_id: 'a1', vod_name: '短剧1', vod_pic: '' }],
            }),
          };
        }
        if (url.includes('iqiyizyapi.com') && url.includes('ac=list')) {
          throw new Error('guest timeout');
        }
        return { ok: false, status: 500 };
      });

      await warmSourceBrowserSources([
        { source: adultSource, isAdult: true },
        { source: adultSource, isAdult: true }, // 重复条目应去重
        { source: guestSource, isAdult: false }, // 单源失败不应影响黄果源预热
      ]);

      const calls = (global.fetch as jest.Mock).mock.calls.map((c) =>
        String(c[0]),
      );
      expect(calls).toHaveLength(4);
      // 多源并发执行，顺序不保证，只断言集合
      expect(calls).toEqual(
        expect.arrayContaining([
          'https://jp98.vip/api.php/provide/vod/?ac=list',
          'https://jp98.vip/api.php/provide/vod/?ac=videolist&t=20&pg=1',
          'https://jp98.vip/api.php/provide/vod/?ac=videolist&t=57&pg=1',
          'https://iqiyizyapi.com/api.php/provide/vod/?ac=list',
        ]),
      );

      // 预热后直接读取应命中 Redis 缓存，不再发请求
      const cats = await fetchSourceCategories(adultSource);
      const list = await fetchSourceVideoList(adultSource, '57', 1);
      expect(cats).toHaveLength(2);
      expect(list.items[0].id).toBe('a1');
      expect(global.fetch).toHaveBeenCalledTimes(4);
    });

    it('预热最多覆盖 maxWarmCategories 个分类且首个分类被能力核验复用', async () => {
      const guestSource = {
        key: 'iqiyizyapi.com',
        name: '爱奇艺',
        api: 'https://iqiyizyapi.com/api.php/provide/vod/',
      };

      (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
        if (url.includes('ac=list')) {
          return {
            ok: true,
            json: async () => ({
              class: [
                { type_id: 1, type_name: '电影' },
                { type_id: 2, type_name: '连续剧' },
                { type_id: 3, type_name: '综艺' },
              ],
            }),
          };
        }
        if (url.includes('t=2')) {
          return { ok: false, status: 502 };
        }
        if (url.includes('ac=videolist')) {
          return {
            ok: true,
            json: async () => ({
              list: [{ vod_id: 'v1', vod_name: '片源', vod_pic: '' }],
            }),
          };
        }
        return { ok: false, status: 500 };
      });

      await warmSourceBrowserSources([
        { source: guestSource, isAdult: false, maxWarmCategories: 3 },
      ]);

      expect(
        (global.fetch as jest.Mock).mock.calls.map((c) => String(c[0])),
      ).toEqual([
        'https://iqiyizyapi.com/api.php/provide/vod/?ac=list',
        'https://iqiyizyapi.com/api.php/provide/vod/?ac=videolist&t=1&pg=1',
        'https://iqiyizyapi.com/api.php/provide/vod/?ac=videolist&t=2&pg=1',
        'https://iqiyizyapi.com/api.php/provide/vod/?ac=videolist&t=3&pg=1',
      ]);

      // 成功的第 1、3 分类应直接命中 Redis 缓存
      await fetchSourceVideoList(guestSource, '1', 1);
      await fetchSourceVideoList(guestSource, '3', 1);
      expect(global.fetch).toHaveBeenCalledTimes(4);
    });
  });

  describe('probeSourceCategories 分类能力探测', () => {
    it('分类非空且首个分类列表有返回的源判定为具备能力', async () => {
      mockCmsSource();

      const result = await probeSourceCategories(sampleSource);

      expect(result).not.toBeNull();
      expect(result?.categories).toEqual([{ type_id: 1, type_name: '电影' }]);
      expect(result?.freshUntil).toBeGreaterThan(Date.now() - 1000);
    });

    it('无 class 的源返回空数组且负缓存生效（不再重复回源）', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({ list: [] }),
      });

      const first = await probeSourceCategories(sampleSource);
      expect(first?.categories).toEqual([]);

      const callsAfterFirst = (global.fetch as jest.Mock).mock.calls.length;
      const second = await probeSourceCategories(sampleSource);
      expect(second?.categories).toEqual([]);
      expect((global.fetch as jest.Mock).mock.calls.length).toBe(
        callsAfterFirst,
      );
    });

    it('上游异常的源按无分类负缓存（返回空数组且不再重复回源）', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({}),
      });

      const first = await probeSourceCategories(sampleSource);
      expect(first?.categories).toEqual([]);

      const callsAfterFirst = (global.fetch as jest.Mock).mock.calls.length;
      const second = await probeSourceCategories(sampleSource);
      expect(second?.categories).toEqual([]);
      expect((global.fetch as jest.Mock).mock.calls.length).toBe(
        callsAfterFirst,
      );
    });

    it('首个分类列表无返回的源判定为无能力（负缓存）', async () => {
      mockCmsSource({ listItems: [] });

      const result = await probeSourceCategories(sampleSource);
      expect(result?.categories).toEqual([]);
    });

    it('响应超过探测预算的源返回 null（软超时竞速）', async () => {
      const deferred = createDeferred<{
        ok: boolean;
        json: () => Promise<unknown>;
      }>();
      (global.fetch as jest.Mock).mockReturnValue(deferred.promise);

      const result = await probeSourceCategories(sampleSource);
      expect(result).toBeNull();

      // 释放挂起的 loader，让后台核验落缓存后自然收尾
      deferred.resolve({
        ok: true,
        json: async () => ({
          class: [{ type_id: 9, type_name: '迟到的分类' }],
        }),
      });
      await flushMicrotasks();
    });
  });

  describe('probeSourceCapabilities 定时能力核验', () => {
    it('分类与首个分类列表均可用时写入正能力缓存', async () => {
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
        6 * 60 * 60,
      );
    });

    it('首个分类列表无返回时写入负缓存（片源库隐藏）', async () => {
      mockCmsSource({ listItems: [] });

      await probeSourceCapabilities([{ source: sampleSource }]);

      expect(mockDbSetCacheHashField).toHaveBeenCalledWith(
        CATEGORIES_KEY,
        'test-site',
        expect.objectContaining({ data: [] }),
        6 * 60 * 60,
      );
    });

    it('分类请求失败的源同样写入负缓存', async () => {
      (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
        if (String(url).includes('ac=list')) {
          return { ok: false, status: 500, json: async () => ({}) };
        }
        return { ok: true, json: async () => ({ list: [] }) };
      });

      await probeSourceCapabilities([{ source: sampleSource }]);

      expect(mockDbSetCacheHashField).toHaveBeenCalledWith(
        CATEGORIES_KEY,
        'test-site',
        expect.objectContaining({ data: [] }),
        6 * 60 * 60,
      );
    });

    it('核验后清理孤儿源 field、过期列表 field 与旧版 string key', async () => {
      mockCmsSource();
      // 孤儿源（已不在配置中）与过期/新鲜的列表 field
      hashStore.set(`${CATEGORIES_KEY}|orphan-src`, {
        data: [{ type_id: 1, type_name: '电影' }],
        freshUntil: Date.now(),
      });
      hashStore.set(`${LISTS_KEY}|orphan-src|1|1`, {
        data: { items: [{}], meta: {} },
        freshUntil: Date.now(),
      });
      // test-site|1|1 会被本次核验刷新为新鲜值，改用无关分类验证过期清理
      hashStore.set(`${LISTS_KEY}|test-site|9|1`, {
        data: { items: [{}], meta: {} },
        freshUntil: Date.now() - 7 * 60 * 60 * 1000,
      });
      hashStore.set(`${LISTS_KEY}|test-site|2|1`, {
        data: { items: [{}], meta: {} },
        freshUntil: Date.now(),
      });
      mockDbKeys.mockResolvedValue(['cache:source-browser-list-v1:x']);

      await probeSourceCapabilities([{ source: sampleSource }]);

      expect(mockDbDeleteCacheHashField).toHaveBeenCalledWith(
        CATEGORIES_KEY,
        'orphan-src',
      );
      expect(mockDbDeleteCacheHashField).toHaveBeenCalledWith(
        LISTS_KEY,
        'orphan-src|1|1',
      );
      expect(mockDbDeleteCacheHashField).toHaveBeenCalledWith(
        LISTS_KEY,
        'test-site|9|1',
      );
      expect(mockDbDeleteCacheHashField).not.toHaveBeenCalledWith(
        LISTS_KEY,
        'test-site|2|1',
      );
      expect(mockDbKeys).toHaveBeenCalledWith('cache:source-browser-*');
      // keys 返回带 cache: 前缀的原始 Redis key，deleteCache 前需剥离前缀
      expect(mockDbDeleteCache).toHaveBeenCalledWith(
        'source-browser-list-v1:x',
      );
    });
  });

  describe('readCachedSourceCategories 纯缓存读', () => {
    it('命中 Redis 缓存返回分类且绝不回源', async () => {
      const freshUntil = Date.now() + 60_000;
      hashStore.set(`${CATEGORIES_KEY}|test-site`, {
        data: [{ type_id: 1, type_name: '电影' }],
        freshUntil,
      });

      const result = await readCachedSourceCategories(sampleSource);

      expect(result.categories).toEqual([{ type_id: 1, type_name: '电影' }]);
      expect(result.freshUntil).toBe(freshUntil);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('缓存未命中返回空数组且不回源', async () => {
      const result = await readCachedSourceCategories(sampleSource);

      expect(result.categories).toEqual([]);
      expect(result.freshUntil).toBe(0);
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});

export {};
