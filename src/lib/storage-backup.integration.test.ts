/** @jest-environment node */
import { execFileSync, spawn } from 'child_process';
import { once } from 'events';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { createClient } from 'redis';

import type { AdminConfig } from './admin.types';
import { RedisStorage } from './redis.db';
import { prepareStorageRestore } from './storage-backup';
import type { PlayRecord } from './types';

// 只使用本测试启动的 Unix socket 实例，忽略应用的 REDIS_URL。
const binary = process.env.TEST_REDIS_SERVER || 'redis-server';
let available = true;
try {
  execFileSync(binary, ['--version'], { stdio: 'ignore' });
} catch {
  available = false;
}
(available ? describe : describe.skip)('Redis 业务数据恢复', () => {
  let dir: string;
  let server: ReturnType<typeof spawn>;
  let client: ReturnType<typeof createClient>;
  let storage: RedisStorage;
  const symbol = Symbol.for('__KLMTV_REDIS_CLIENT__');
  const config = { SiteConfig: { SiteName: '原配置' } } as AdminConfig;
  const checkConfig = async (value: AdminConfig) => value;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mytv-test-'));
    const path = join(dir, 'redis.sock');
    server = spawn(
      binary,
      [
        '--port',
        '0',
        '--unixsocket',
        path,
        '--dir',
        dir,
        '--save',
        '',
        '--appendonly',
        'no',
      ],
      { stdio: 'ignore' },
    );
    client = createClient({
      socket: {
        path,
        reconnectStrategy: (retries) => (retries < 50 ? 20 : false),
      },
    });
    client.on('error', () => undefined);
    await client.connect();
    Reflect.set(globalThis, symbol, client);
    storage = new RedisStorage();
  });
  afterAll(async () => {
    Reflect.deleteProperty(globalThis, symbol);
    if (client?.isOpen) await client.close();
    if (server?.exitCode === null) {
      const exit = once(server, 'exit');
      server.kill();
      await exit;
    }
    if (dir) await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await client.flushDb();
    await storage.setAdminConfig(config);
    await client.hSet('user_login_stats:alice', 'loginCount', '4');
    await client.set('cache:keep', 'live', { EX: 3600 });
  });

  it('配置并发写入只接受一个版本，滑动窗口支持跨实例检查和重置', async () => {
    const other = new RedisStorage();
    const updated = { ...config, ConfigFile: 'new' };
    expect(
      await storage.compareAndSetAdminConfig(JSON.stringify(config), updated),
    ).toBe(true);
    expect(
      await other.compareAndSetAdminConfig(JSON.stringify(config), config),
    ).toBe(false);
    expect(await other.getAdminConfig()).toEqual(updated);
    expect(await storage.rateWindow('login', 'consume', 1, 60000)).toBe(0);
    expect(await other.rateWindow('login', 'peek', 1, 60000)).toBeGreaterThan(
      0,
    );
    await other.rateWindow('login', 'reset', 1, 60000);
    expect(await storage.rateWindow('login', 'peek', 1, 60000)).toBe(0);
  });

  it('采样统计包含 Hash，清理只删除孤儿和过期字段', async () => {
    const key = 'source-browser:lists';
    await storage.setCacheHashField(key, 'good|1|1', { freshUntil: 10 });
    await storage.setCacheHashField(key, 'good|2|1', { freshUntil: 1 });
    await storage.setCacheHashField(key, 'gone|1|1', { freshUntil: 10 });
    const sizes = await storage.sampleCacheSizes();
    expect(sizes.get('cache:keep')).toBe(4);
    expect(sizes.get('cache:' + key)).toBeGreaterThan(0);
    await storage.pruneListCache(key, ['good'], 5);
    expect(await storage.getCacheHash(key)).toEqual({
      'good|1|1': { freshUntil: 10 },
    });
  });

  it('排行榜跳过过期用户并补足名额，同时清理用户集合和三个排行索引', async () => {
    await storage.setSlotUserData('expired', { coins: 100 });
    await storage.setSlotUserData('active', { coins: 50 });
    await storage.setSlotUserData('other', { coins: 20 });
    await client.del('slot:user:expired');

    expect(await storage.getSlotLeaderboard('coins', 2)).toEqual([
      { username: 'active', coins: 50 },
      { username: 'other', coins: 20 },
    ]);
    expect(await client.sIsMember('slot:users', 'expired')).toBe(0);
    for (const rank of ['coins', 'biggestWin', 'totalWins']) {
      expect(await client.zCard(`slot:rank:${rank}`)).toBe(2);
    }
  });

  it('缓存字段写入时续期，批量清理旧前缀保留当前 Hash', async () => {
    const key = 'source-browser:lists';
    await storage.setCacheHashField(key, 'a', { page: 1 }, 30);
    await storage.setCacheHashField(key, 'b', { page: 2 }, 3600);
    await storage.setCache('source-browser-old', 'legacy');
    expect(await storage.clearCacheByPrefix('source-browser-')).toBe(1);
    expect(await client.ttl(`cache:${key}`)).toBeGreaterThan(3500);
    expect(await storage.getCacheHash(key)).toEqual({
      a: { page: 1 },
      b: { page: 2 },
    });
  });

  it('恢复分集设置、登录统计、排行榜及剩余 TTL，并保留业务范围外的键', async () => {
    await client.set('u:alice:episodeskip:src+1', '{"intro":8}');
    await client.hSet('slot:user:alice', 'coins', '42');
    await client.expire('slot:user:alice', 3600);
    await client.zAdd('slot:rank:coins', { score: 42, value: 'alice' });
    await client.sAdd('slot:users', 'alice');
    const backup = await storage.exportBackup();
    await client.del([
      'user_login_stats:alice',
      'slot:user:alice',
      'slot:rank:coins',
      'slot:users',
      'u:alice:episodeskip:src+1',
    ]);
    await client.set('u:other:episodeskip:src+1', '{}');
    await storage.restoreBackup(
      await prepareStorageRestore(backup, checkConfig),
    );
    expect(await client.hGet('user_login_stats:alice', 'loginCount')).toBe('4');
    expect(await client.get('u:alice:episodeskip:src+1')).toBe('{"intro":8}');
    expect(await client.hGet('slot:user:alice', 'coins')).toBe('42');
    expect(await client.ttl('slot:user:alice')).toBeGreaterThan(3500);
    expect(await client.zScore('slot:rank:coins', 'alice')).toBe(42);
    expect(await client.sMembers('slot:users')).toEqual(['alice']);
    expect(await client.exists('u:other:episodeskip:src+1')).toBe(0);
    expect(await client.get('cache:keep')).toBe('live');
  });

  it('旧备份覆盖原有键族，保留旧格式未包含的数据', async () => {
    await client.hSet('u:old:favh', 'stale', '{}');
    await storage.restoreBackup(
      await prepareStorageRestore(
        {
          adminConfig: config,
          userData: {
            alice: { password: 'sample', searchHistory: ['a', 'b'] },
          },
        },
        checkConfig,
      ),
    );
    expect(await client.exists('u:old:favh')).toBe(0);
    expect(await client.hGet('user_login_stats:alice', 'loginCount')).toBe('4');
    expect(await storage.verifyUser('alice', 'sample')).toBe(true);
    expect(await storage.getSearchHistory('alice')).toEqual(['a', 'b']);
  });

  it('暂存失败时保留原始业务数据', async () => {
    const backup = await storage.exportBackup();
    backup.entries.push([
      'slot:rank:coins',
      'zset',
      ['alice', 'bad-score'],
      -1,
    ]);
    const restore = await prepareStorageRestore(backup, checkConfig);
    await client.hSet('user_login_stats:alice', 'loginCount', '9');
    await expect(storage.restoreBackup(restore)).rejects.toThrow();
    expect(await client.hGet('user_login_stats:alice', 'loginCount')).toBe('9');
    expect(await storage.getAdminConfig()).toEqual(config);
    expect(await client.get('cache:keep')).toBe('live');
  });

  it('删号清理全部用户键并保留其他用户；合并只替换指定字段', async () => {
    const keys = [
      'u:alice:pwd',
      'u:alice:sh',
      'u:alice:prh',
      'u:alice:favh',
      'u:alice:skiph',
      'slot:user:alice',
      'u:alice:episodeskip:src+1',
    ];
    for (const key of keys) await client.set(key, 'old');
    await client.sAdd('users', 'alice');
    await client.sAdd('slot:users', 'alice');
    await client.zAdd('slot:rank:coins', { score: 1, value: 'alice' });
    await client.hSet('u:bob:prh', { 'src+1': '{}', 'src+2': '{}' });
    await storage.setPlayRecord('bob', 'new+1', { title: '片' } as PlayRecord, [
      'src+1',
    ]);
    await storage.deleteUser('alice');
    expect(await client.exists([...keys, 'user_login_stats:alice'])).toBe(0);
    expect(await client.zScore('slot:rank:coins', 'alice')).toBeNull();
    expect(await client.sMembers('users')).toEqual([]);
    expect(await client.sMembers('slot:users')).toEqual([]);
    expect(await client.hKeys('u:bob:prh')).toEqual(
      expect.arrayContaining(['new+1', 'src+2']),
    );
    expect(await client.hLen('u:bob:prh')).toBe(2);
  });
});
