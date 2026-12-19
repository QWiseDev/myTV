/** @jest-environment node */
import { DbManager } from './db';
import { UpstashRedisStorage } from './upstash.db';

const CORE_UPSTASH_SYMBOL = Symbol.for('__KLMTV_UPSTASH_REDIS_CLIENT__');
const CACHE_REDIS_SYMBOL = Symbol.for('__KLMTV_CACHE_REDIS_CLIENT__');
const TEST_CORE_SYMBOL = Symbol.for('__TEST_SPLIT_CORE_UPSTASH__');
const TEST_CACHE_SYMBOL = Symbol.for('__TEST_SPLIT_CACHE_UPSTASH__');

const ENV_KEYS = [
  'CORE_STORAGE_TYPE',
  'NEXT_PUBLIC_STORAGE_TYPE',
  'CORE_UPSTASH_URL',
  'CORE_UPSTASH_TOKEN',
  'UPSTASH_URL',
  'UPSTASH_TOKEN',
  'CACHE_STORAGE_TYPE',
  'CACHE_REDIS_URL',
  'CACHE_UPSTASH_URL',
  'CACHE_UPSTASH_TOKEN',
];

function createUpstashPipeline() {
  return {
    set: jest.fn(),
    del: jest.fn(),
    hset: jest.fn(),
    hdel: jest.fn(),
    hgetall: jest.fn(),
    hincrby: jest.fn(),
    expire: jest.fn(),
    sadd: jest.fn(),
    srem: jest.fn(),
    zadd: jest.fn(),
    zrem: jest.fn(),
    lrem: jest.fn(),
    lpush: jest.fn(),
    ltrim: jest.fn(),
    incr: jest.fn(),
    exec: jest.fn().mockResolvedValue([]),
  };
}

function createRedisMulti() {
  return {
    set: jest.fn(),
    del: jest.fn(),
    hSet: jest.fn(),
    hDel: jest.fn(),
    hGetAll: jest.fn(),
    hIncrBy: jest.fn(),
    expire: jest.fn(),
    sAdd: jest.fn(),
    sRem: jest.fn(),
    zAdd: jest.fn(),
    zRem: jest.fn(),
    lRem: jest.fn(),
    lPush: jest.fn(),
    lTrim: jest.fn(),
    incr: jest.fn(),
    exec: jest.fn().mockResolvedValue([3, 0]),
  };
}

describe('核心库与缓存库拆分', () => {
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    savedEnv = Object.fromEntries(
      ENV_KEYS.map((key) => [key, process.env[key]]),
    );
    for (const key of ENV_KEYS) delete process.env[key];
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    Reflect.deleteProperty(globalThis, CORE_UPSTASH_SYMBOL);
    Reflect.deleteProperty(globalThis, CACHE_REDIS_SYMBOL);
    Reflect.deleteProperty(globalThis, TEST_CORE_SYMBOL);
    Reflect.deleteProperty(globalThis, TEST_CACHE_SYMBOL);
    jest.restoreAllMocks();
  });

  it('DbManager 将业务方法路由到核心 Upstash，将缓存/限流路由到独立 Redis', async () => {
    process.env.CORE_STORAGE_TYPE = 'upstash';
    process.env.CACHE_STORAGE_TYPE = 'redis';
    process.env.CACHE_REDIS_URL = 'redis://localhost:6379';

    const corePipeline = createUpstashPipeline();
    const coreClient = {
      get: jest.fn().mockResolvedValue(JSON.stringify({ SiteName: '核心' })),
      hget: jest.fn().mockResolvedValue(null),
      scan: jest.fn().mockResolvedValue(['0', []]),
      smembers: jest.fn().mockResolvedValue([]),
      pipeline: jest.fn(() => corePipeline),
      multi: jest.fn(),
    };
    Reflect.set(globalThis, CORE_UPSTASH_SYMBOL, coreClient);

    const cacheMulti = createRedisMulti();
    const cacheClient = {
      isOpen: true,
      connect: jest.fn().mockResolvedValue(undefined),
      get: jest.fn().mockResolvedValue(JSON.stringify({ from: 'cache' })),
      set: jest.fn().mockResolvedValue('OK'),
      setEx: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
      multi: jest.fn(() => cacheMulti),
      sendCommand: jest.fn().mockResolvedValue(['0', []]),
    };
    Reflect.set(globalThis, CACHE_REDIS_SYMBOL, cacheClient);

    const manager = new DbManager();

    expect(await manager.getAdminConfig()).toEqual({ SiteName: '核心' });
    expect(coreClient.get).toHaveBeenCalledWith('admin:config');

    await expect(manager.getCache('foo')).resolves.toEqual({
      from: 'cache',
    });
    expect(cacheClient.get).toHaveBeenCalledWith('cache:foo');
    expect(coreClient.get).not.toHaveBeenCalledWith('cache:foo');

    await manager.setCache('foo', { a: 1 }, 60);
    expect(cacheClient.setEx).toHaveBeenCalledWith('cache:foo', 60, '{"a":1}');

    await manager.setCacheHashField('lists', 'k', { items: [] }, 120);
    expect(cacheMulti.hSet).toHaveBeenCalledWith(
      'cache:lists',
      'k',
      '{"items":[]}',
    );
    expect(cacheMulti.expire).toHaveBeenCalledWith('cache:lists', 120);

    await expect(manager.incrementRateLimit('rate:test', 60)).resolves.toBe(3);
    expect(cacheMulti.incr).toHaveBeenCalledWith('rate:test');
    expect(cacheMulti.expire).toHaveBeenCalledWith('rate:test', 60, 'NX');

    await manager.getPlayRecord('alice', 'src', '1');
    expect(coreClient.hget).toHaveBeenCalledWith('u:alice:prh', 'src+1');
    expect(cacheClient.get).not.toHaveBeenCalledWith('u:alice:prh');
  });

  it('独立缓存缺少凭证时核心配置和播放记录仍可读', async () => {
    process.env.CORE_STORAGE_TYPE = 'upstash';
    process.env.CACHE_STORAGE_TYPE = 'upstash';
    const core = {
      get: jest.fn().mockResolvedValue({ SiteName: '核心' }),
      hget: jest.fn().mockResolvedValue({ title: '节目' }),
    };
    Reflect.set(globalThis, CORE_UPSTASH_SYMBOL, core);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const manager = new DbManager();
    expect(await manager.getAdminConfig()).toEqual({ SiteName: '核心' });
    expect(await manager.getCache('missing')).toBeNull();
    await expect(manager.setCache('test', 1)).rejects.toThrow('UPSTASH_URL');
    expect(await manager.getPlayRecord('a', 'src', '1')).toEqual({
      title: '节目',
    });
    expect(core.get).toHaveBeenCalledTimes(1);
  });

  it('未配置 CACHE_STORAGE_TYPE 时缓存自动复用核心库', async () => {
    process.env.CORE_STORAGE_TYPE = 'upstash';

    const corePipeline = createUpstashPipeline();
    const coreClient = {
      get: jest.fn().mockResolvedValue(JSON.stringify({ cached: true })),
      setex: jest.fn().mockResolvedValue('OK'),
      pipeline: jest.fn(() => corePipeline),
    };
    Reflect.set(globalThis, CORE_UPSTASH_SYMBOL, coreClient);

    const manager = new DbManager();

    await manager.setCache('shared', { ok: true }, 30);
    expect(coreClient.setex).toHaveBeenCalledWith(
      'cache:shared',
      30,
      '{"ok":true}',
    );
    await expect(manager.getCache('shared')).resolves.toEqual({
      cached: true,
    });
    expect(coreClient.get).toHaveBeenCalledWith('cache:shared');
  });

  it('核心库内部统计缓存、备份恢复清缓存与 keys 均委托给缓存库', async () => {
    const corePipeline = createUpstashPipeline();
    const coreClient = {
      smembers: jest.fn().mockResolvedValue([]),
      scan: jest.fn().mockResolvedValue(['0', []]),
      get: jest.fn(),
      del: jest.fn(),
      pipeline: jest.fn(() => corePipeline),
    };
    const cachePipeline = createUpstashPipeline();
    const cacheClient = {
      get: jest.fn().mockResolvedValue(null),
      setex: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
      scan: jest.fn().mockResolvedValue(['0', ['cache:item']]),
      pipeline: jest.fn(() => cachePipeline),
    };
    Reflect.set(globalThis, TEST_CORE_SYMBOL, coreClient);
    Reflect.set(globalThis, TEST_CACHE_SYMBOL, cacheClient);

    const core = new UpstashRedisStorage({ globalKey: TEST_CORE_SYMBOL });
    const cache = new UpstashRedisStorage({ globalKey: TEST_CACHE_SYMBOL });
    core.setCacheStorage(cache);

    await core.updatePlayStatistics('alice', 'src', '1', 100);
    expect(cacheClient.del).toHaveBeenCalledWith('cache:play_stats_summary');
    expect(coreClient.del).not.toHaveBeenCalled();

    await core.getPlayStats();
    expect(cacheClient.get).toHaveBeenCalledWith('cache:play_stats_summary');
    expect(cacheClient.setex).toHaveBeenCalledWith(
      'cache:play_stats_summary',
      1800,
      expect.any(String),
    );
    expect(coreClient.get).not.toHaveBeenCalled();

    coreClient.scan.mockClear();
    await expect(core.keys('cache:*')).resolves.toEqual(['cache:item']);
    expect(cacheClient.scan).toHaveBeenCalled();
    expect(coreClient.scan).not.toHaveBeenCalled();
  });
});
