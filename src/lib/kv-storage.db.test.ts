/** @jest-environment node */
import { resetDirectMessagePresenceThrottle } from './kv-storage/direct-messages';
import { RedisStorage } from './redis.db';
import { UserAlreadyExistsError } from './storage-shared';
import type { EpisodeSkipConfig, PlayRecord } from './types';
import { UpstashRedisStorage } from './upstash.db';

const REDIS_SYMBOL = Symbol.for('__KLMTV_REDIS_CLIENT__');
const UPSTASH_SYMBOL = Symbol.for('__KLMTV_UPSTASH_REDIS_CLIENT__');

function makePlayRecord(overrides: Partial<PlayRecord> = {}): PlayRecord {
  return {
    title: '测试剧集',
    source_name: '源A',
    cover: 'https://example.com/a.jpg',
    year: '2026',
    index: 1,
    total_episodes: 12,
    play_time: 120,
    total_time: 2400,
    save_time: 1_700_000_000_000,
    search_title: '测试剧集',
    ...overrides,
  };
}

function createRedisMock() {
  const multi = {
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
    exec: jest.fn().mockResolvedValue([]),
  };

  const client = {
    isOpen: true,
    connect: jest.fn().mockResolvedValue(undefined),
    sendCommand: jest.fn(),
    multi: jest.fn(() => multi),
    get: jest.fn(),
    mGet: jest.fn(),
    set: jest.fn(),
    setEx: jest.fn(),
    del: jest.fn(),
    exists: jest.fn(),
    expire: jest.fn(),
    ttl: jest.fn(),
    hGet: jest.fn(),
    hGetAll: jest.fn(),
    hSet: jest.fn(),
    hDel: jest.fn(),
    lRange: jest.fn(),
    lRem: jest.fn(),
    sAdd: jest.fn(),
    sMembers: jest.fn(),
    eval: jest.fn(),
  };

  return { client, multi };
}

function createUpstashMock() {
  const makeBatch = () => ({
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
  });

  const pipeline = makeBatch();
  const multi = makeBatch();

  const client = {
    scan: jest.fn(),
    pipeline: jest.fn(() => pipeline),
    multi: jest.fn(() => multi),
    get: jest.fn(),
    mget: jest.fn(),
    set: jest.fn(),
    setex: jest.fn(),
    del: jest.fn(),
    exists: jest.fn(),
    expire: jest.fn(),
    hget: jest.fn(),
    hgetall: jest.fn(),
    hset: jest.fn(),
    hdel: jest.fn(),
    lrange: jest.fn(),
    lrem: jest.fn(),
    sadd: jest.fn(),
    smembers: jest.fn(),
    zrange: jest.fn(),
    eval: jest.fn(),
  };

  return { client, pipeline, multi };
}

describe('KvStorageBase 双后端驱动兼容性', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, REDIS_SYMBOL);
    Reflect.deleteProperty(globalThis, UPSTASH_SYMBOL);
    resetDirectMessagePresenceThrottle();
    jest.restoreAllMocks();
  });

  it('Upstash 分类读取错误在严格模式下抛出，正常空结果仍返回空对象', async () => {
    const { client } = createUpstashMock();
    Reflect.set(globalThis, UPSTASH_SYMBOL, client);
    const storage = new UpstashRedisStorage();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    client.hgetall
      .mockRejectedValueOnce(new Error('断线'))
      .mockResolvedValueOnce(null);
    await expect(storage.getCacheHash('categories', true)).rejects.toThrow(
      '断线',
    );
    await expect(storage.getCacheHash('categories', true)).resolves.toEqual({});
  });

  it('setCacheStorage 委托 getCacheHash 时正确透传 strict 标志', async () => {
    const redisMock = createRedisMock();
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);
    const core = new RedisStorage();
    const cacheBackendGetCacheHash = jest
      .fn()
      .mockRejectedValueOnce(new Error('cache down'));
    core.setCacheStorage({
      getCacheHash: cacheBackendGetCacheHash,
    } as unknown as Parameters<typeof core.setCacheStorage>[0]);

    await expect(core.getCacheHash('categories', true)).rejects.toThrow(
      'cache down',
    );
    expect(cacheBackendGetCacheHash).toHaveBeenCalledWith('categories', true);
  });

  it('Redis 与 Upstash 兼容 JSON 字符串和自动反序列化对象的播放记录读取', async () => {
    const record = makePlayRecord();

    const redisMock = createRedisMock();
    redisMock.client.hGet.mockResolvedValue(JSON.stringify(record));
    redisMock.client.hGetAll.mockResolvedValue({
      'src+1': JSON.stringify(record),
    });
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);

    const upstashMock = createUpstashMock();
    // Upstash REST 客户端可能直接返回已解析对象
    upstashMock.client.hget.mockResolvedValue(record);
    upstashMock.client.hgetall.mockResolvedValue({
      'src+1': record,
      'src+2': JSON.stringify(makePlayRecord({ title: '字符串形态' })),
    });
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    const redis = new RedisStorage();
    const upstash = new UpstashRedisStorage();

    expect(await redis.getPlayRecord('alice', 'src+1')).toEqual(record);
    expect(await redis.getAllPlayRecords('alice')).toEqual({ 'src+1': record });

    expect(await upstash.getPlayRecord('alice', 'src+1')).toEqual(record);
    expect(await upstash.getAllPlayRecords('alice')).toEqual({
      'src+1': record,
      'src+2': makePlayRecord({ title: '字符串形态' }),
    });
  });

  it('setPlayRecord 带 replacedKeys 时在 Upstash 走原子 multi 事务，在 Redis 走 multi', async () => {
    const record = makePlayRecord();

    const redisMock = createRedisMock();
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);
    const redis = new RedisStorage();
    await redis.setPlayRecord('alice', 'new+1', record, ['old+1', 'old+2']);
    expect(redisMock.client.multi).toHaveBeenCalledTimes(1);
    expect(redisMock.multi.hSet).toHaveBeenCalledWith(
      'u:alice:prh',
      'new+1',
      JSON.stringify(record),
    );
    expect(redisMock.multi.hDel).toHaveBeenCalledWith('u:alice:prh', [
      'old+1',
      'old+2',
    ]);
    expect(redisMock.multi.exec).toHaveBeenCalledTimes(1);

    const upstashMock = createUpstashMock();
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);
    const upstash = new UpstashRedisStorage();
    await upstash.setPlayRecord('alice', 'new+1', record, ['old+1', 'old+2']);
    expect(upstashMock.client.multi).toHaveBeenCalledTimes(1);
    expect(upstashMock.client.pipeline).not.toHaveBeenCalled();
    expect(upstashMock.multi.hset).toHaveBeenCalledWith('u:alice:prh', {
      'new+1': JSON.stringify(record),
    });
    expect(upstashMock.multi.hdel).toHaveBeenCalledWith(
      'u:alice:prh',
      'old+1',
      'old+2',
    );
    expect(upstashMock.multi.exec).toHaveBeenCalledTimes(1);
  });

  it('registerUser 保持 SET NX 原子性并在重名时抛出 UserAlreadyExistsError', async () => {
    const redisMock = createRedisMock();
    redisMock.client.set
      .mockResolvedValueOnce('OK')
      .mockResolvedValueOnce(null);
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);
    const redis = new RedisStorage();

    await redis.registerUser('alice', 'pass123');
    expect(redisMock.client.set).toHaveBeenCalledWith(
      'u:alice:pwd',
      expect.any(String),
      { NX: true },
    );
    expect(redisMock.client.sAdd).toHaveBeenCalledWith('users', 'alice');
    await expect(redis.registerUser('alice', 'pass123')).rejects.toThrow(
      UserAlreadyExistsError,
    );

    const upstashMock = createUpstashMock();
    upstashMock.client.set
      .mockResolvedValueOnce('OK')
      .mockResolvedValueOnce(null);
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);
    const upstash = new UpstashRedisStorage();

    await upstash.registerUser('bob', 'pass123');
    expect(upstashMock.client.set).toHaveBeenCalledWith(
      'u:bob:pwd',
      expect.any(String),
      { nx: true },
    );
    expect(upstashMock.client.sadd).toHaveBeenCalledWith('users', 'bob');
    await expect(upstash.registerUser('bob', 'pass123')).rejects.toThrow(
      UserAlreadyExistsError,
    );
  });

  it('getAllUsers 索引为空时通过 SCAN 回填，Upstash 多成员正确展开参数', async () => {
    const upstashMock = createUpstashMock();
    upstashMock.client.smembers.mockResolvedValue([]);
    upstashMock.client.scan
      .mockResolvedValueOnce(['1', ['u:alice:pwd']])
      .mockResolvedValueOnce(['0', ['u:bob:pwd']]);
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    const upstash = new UpstashRedisStorage();
    expect(await upstash.getAllUsers()).toEqual(['alice', 'bob']);
    expect(upstashMock.client.sadd).toHaveBeenCalledWith(
      'users',
      'alice',
      'bob',
    );
  });

  it('Redis incrementRateLimit 在服务端不支持 EXPIRE NX 时自动回退两步逻辑', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const redisMock = createRedisMock();
    redisMock.multi.exec.mockRejectedValueOnce(new Error('ERR syntax error'));
    redisMock.client.sendCommand
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);

    const redis = new RedisStorage();
    expect(await redis.incrementRateLimit('rate:k', 60)).toBe(1);
    expect(redisMock.client.expire).toHaveBeenCalledWith('rate:k', 60);

    // 确认已记住回退标记，不再重复尝试 multi
    expect(await redis.incrementRateLimit('rate:k', 60)).toBe(2);
    expect(redisMock.client.multi).toHaveBeenCalledTimes(1);
    expect(redisMock.client.expire).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('Upstash incrementRateLimit 使用 pipeline 执行 INCR + EXPIRE NX', async () => {
    const upstashMock = createUpstashMock();
    upstashMock.pipeline.exec.mockResolvedValue([5, 0]);
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    const upstash = new UpstashRedisStorage();
    expect(await upstash.incrementRateLimit('rate:u', 120)).toBe(5);
    expect(upstashMock.pipeline.incr).toHaveBeenCalledWith('rate:u');
    expect(upstashMock.pipeline.expire).toHaveBeenCalledWith(
      'rate:u',
      120,
      'NX',
    );
  });

  it('getCache / setCache 正确处理 HTML 异常页、已解析对象、布尔值和非法 TTL', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const upstashMock = createUpstashMock();
    upstashMock.client.get
      .mockResolvedValueOnce('<!DOCTYPE html><html>err</html>')
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce(false);
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    const upstash = new UpstashRedisStorage();
    expect(await upstash.getCache('html')).toBeNull();
    expect(await upstash.getCache('obj')).toEqual({ ok: true });
    expect(await upstash.getCache('bool')).toBe(false);
    await expect(upstash.setCache('bad', { a: 1 }, 0)).rejects.toThrow(
      'Invalid TTL',
    );
    expect(errorSpy).toHaveBeenCalled();
  });

  it('getAllEpisodeSkipConfigs 兼容 Upstash 已解析对象与 Redis JSON 字符串', async () => {
    const cfg: EpisodeSkipConfig = {
      source: 'src',
      id: 'ep+1',
      title: '测试',
      segments: [{ start: 0, end: 90, type: 'opening' }],
      updated_time: 100,
    };

    const upstashMock = createUpstashMock();
    upstashMock.client.scan.mockResolvedValue([
      '0',
      ['u:alice:episodeskip:src+ep+1'],
    ]);
    upstashMock.client.mget.mockResolvedValue([cfg]);
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    const upstash = new UpstashRedisStorage();
    expect(await upstash.getAllEpisodeSkipConfigs('alice')).toEqual({
      'src+ep+1': cfg,
    });
  });

  it('Upstash 缓存写入与续期使用 pipeline，无 TTL 时只写字段', async () => {
    const { client, pipeline, multi } = createUpstashMock();
    Reflect.set(globalThis, UPSTASH_SYMBOL, client);
    const storage = new UpstashRedisStorage();
    await storage.setCacheHashField('lists', 'a', [1], 60);
    expect(pipeline.hset).toHaveBeenCalledWith('cache:lists', { a: '[1]' });
    expect(pipeline.expire).toHaveBeenCalledWith('cache:lists', 60);
    expect(multi.hset).not.toHaveBeenCalled();
    await storage.setCacheHashField('lists', 'b', [2]);
    expect(client.hset).toHaveBeenCalledWith('cache:lists', { b: '[2]' });
    expect(pipeline.exec).toHaveBeenCalledTimes(1);
    expect(multi.exec).not.toHaveBeenCalled();
  });

  it('索引清理不可用时仍按分数补齐有效排行', async () => {
    const { client, pipeline } = createUpstashMock();
    Reflect.set(globalThis, UPSTASH_SYMBOL, client);
    client.zrange
      .mockResolvedValueOnce(['a', 9])
      .mockResolvedValueOnce(['a', 9, 'b', 8]);
    pipeline.exec
      .mockResolvedValueOnce([null])
      .mockResolvedValueOnce([null, { coins: 8 }]);
    client.eval.mockRejectedValue(new Error('unsupported'));
    expect(
      await new UpstashRedisStorage().getSlotLeaderboard('coins', 1),
    ).toEqual([{ username: 'b', coins: 8 }]);
  });

  it('setSlotUserData 在 Redis 与 Upstash 中分别使用 value / member 写入 ZSET', async () => {
    const slotData = { coins: 500, biggestWin: 200, totalWins: 3 };

    const redisMock = createRedisMock();
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);
    await new RedisStorage().setSlotUserData('alice', slotData, 3600);
    expect(redisMock.multi.zAdd).toHaveBeenCalledWith('slot:rank:coins', {
      score: 500,
      value: 'alice',
    });

    const upstashMock = createUpstashMock();
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);
    await new UpstashRedisStorage().setSlotUserData('alice', slotData, 3600);
    expect(upstashMock.pipeline.zadd).toHaveBeenCalledWith('slot:rank:coins', {
      score: 500,
      member: 'alice',
    });
  });

  it('deleteUser 清理全部用户键与扫描到的分集跳过键', async () => {
    const upstashMock = createUpstashMock();
    upstashMock.client.scan
      .mockResolvedValueOnce(['0', ['u:alice:episodeskip:src+1']])
      .mockResolvedValueOnce([
        '0',
        ['dm:msgs:alice:bob', 'dm:msgs:bob:charlie'],
      ]);
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    await new UpstashRedisStorage().deleteUser('alice');
    expect(upstashMock.pipeline.del).toHaveBeenCalledWith(
      'u:alice:pwd',
      'u:alice:sh',
      'u:alice:prh',
      'u:alice:favh',
      'u:alice:skiph',
      'user_login_stats:alice',
      'dm:threads:alice',
      'dm:unread:alice',
      'slot:user:alice',
    );
    expect(upstashMock.pipeline.hdel).toHaveBeenCalledWith(
      'dm:presence',
      'alice',
    );
    expect(upstashMock.pipeline.del).toHaveBeenCalledWith(
      'u:alice:episodeskip:src+1',
    );
    expect(upstashMock.pipeline.del).toHaveBeenCalledWith('dm:msgs:alice:bob');
    expect(upstashMock.pipeline.srem).toHaveBeenCalledWith(
      'slot:users',
      'alice',
    );
    expect(upstashMock.pipeline.srem).toHaveBeenCalledWith('users', 'alice');
    expect(upstashMock.pipeline.zrem).toHaveBeenCalledWith(
      'slot:rank:coins',
      'alice',
    );
  });

  it('getContentStats 按多用户聚合播放次数、总时长和最新播放时间', async () => {
    const redisMock = createRedisMock();
    redisMock.client.sMembers.mockResolvedValue(['alice', 'bob']);
    redisMock.client.hGetAll
      .mockResolvedValueOnce({
        'src+a+1': JSON.stringify(
          makePlayRecord({ play_time: 100, save_time: 1000 }),
        ),
      })
      .mockResolvedValueOnce({
        'src+a+1': JSON.stringify(
          makePlayRecord({ play_time: 200, save_time: 2000 }),
        ),
      });
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);

    const stats = await new RedisStorage().getContentStats(10);
    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({
      source: 'src',
      id: 'a+1',
      playCount: 2,
      totalWatchTime: 300,
      averageWatchTime: 150,
      lastPlayed: 2000,
      uniqueUsers: 2,
    });
  });

  it('Redis incrementRateLimit 在参数不支持 EXPIRE NX 且 INCR 已递增时自动回退并补设 TTL', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const redisMock = createRedisMock();
    redisMock.multi.exec.mockRejectedValueOnce(
      new Error("ERR wrong number of arguments for 'expire' command"),
    );
    redisMock.client.sendCommand.mockResolvedValueOnce(2);
    redisMock.client.ttl.mockResolvedValueOnce(-1);
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);

    const redis = new RedisStorage();
    expect(await redis.incrementRateLimit('rate:compat', 60)).toBe(2);
    expect(redisMock.client.ttl).toHaveBeenCalledWith('rate:compat');
    expect(redisMock.client.expire).toHaveBeenCalledWith('rate:compat', 60);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('Redis 连接失败后按 1 秒和 2 秒退避，重连失败仍重试操作', async () => {
    jest.useFakeTimers();
    jest.spyOn(console, 'error').mockImplementation();
    try {
      const { client } = createRedisMock();
      client.isOpen = false;
      client.connect.mockRejectedValueOnce(new Error('offline'));
      client.hGet
        .mockRejectedValueOnce(new Error('Connection lost'))
        .mockRejectedValueOnce(new Error('ECONNREFUSED'))
        .mockResolvedValueOnce(JSON.stringify(makePlayRecord()));
      Reflect.set(globalThis, REDIS_SYMBOL, client);
      const result = new RedisStorage().getPlayRecord('alice', 'src+1');
      await jest.advanceTimersByTimeAsync(999);
      expect(client.hGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(2000);
      expect(client.hGet).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toEqual(makePlayRecord());
      expect(client.connect).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('Upstash 命令级 UpstashError 不触发重试，防止非幂等 Pipeline 重复执行', async () => {
    const upstashMock = createUpstashMock();
    const cmdErr = new Error('Command 2 [ EXPIRE ] failed: ERR syntax error');
    cmdErr.name = 'UpstashError';
    upstashMock.pipeline.exec.mockRejectedValueOnce(cmdErr);
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    const upstash = new UpstashRedisStorage();
    await expect(upstash.incrementRateLimit('rate:cmderr', 60)).rejects.toThrow(
      'Command 2 [ EXPIRE ] failed: ERR syntax error',
    );
    expect(upstashMock.pipeline.exec).toHaveBeenCalledTimes(1);
  });

  it('getAllPlayRecords 遇到单条损坏 JSON 时忽略脏记录而不影响正常数据', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const validRecord = makePlayRecord({ title: '正常记录' });
    const redisMock = createRedisMock();
    redisMock.client.hGetAll.mockResolvedValue({
      'src+bad': '{broken-json',
      'src+ok': JSON.stringify(validRecord),
    });
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);

    const records = await new RedisStorage().getAllPlayRecords('alice');
    expect(records).toEqual({ 'src+ok': validRecord });
    expect(warnSpy).toHaveBeenCalled();
  });

  it('syncDirectMessageInbox 在 Redis 与 Upstash 下正确过滤在线用户、计算未读数并按时间升序返回消息', async () => {
    const now = 1_700_000_100_000;
    const threadBob = {
      peer: 'bob',
      lastMessage: '你好',
      lastSender: 'bob',
      updatedAt: now - 5_000,
    };
    const threadChar = {
      peer: 'charlie',
      lastMessage: '明天见',
      lastSender: 'charlie',
      updatedAt: now - 10_000,
    };
    const msg1 = {
      id: 'm1',
      from: 'bob',
      to: 'alice',
      content: '第一条',
      createdAt: now - 10_000,
    };
    const msg2 = {
      id: 'm2',
      from: 'alice',
      to: 'bob',
      content: '收到',
      createdAt: now - 5_000,
      replyTo: { id: 'm1', from: 'bob', content: '第一条' },
    };

    // Redis 字符串形态 + 打开 bob 会话在原子事务中清零 bob 未读
    const redisMock = createRedisMock();
    redisMock.multi.exec.mockResolvedValue([
      1,
      1,
      {
        alice: String(now),
        bob: String(now - 5_000),
        bannedUser: String(now - 2_000),
        staleUser: String(now - 10 * 60 * 1000),
      },
      {
        bob: JSON.stringify(threadBob),
        charlie: JSON.stringify(threadChar),
      },
      {
        bob: '3',
        charlie: '2',
      },
      1,
    ]);
    // LPUSH 存储：最新在前
    redisMock.client.lRange.mockResolvedValue([
      JSON.stringify(msg2),
      JSON.stringify(msg1),
    ]);
    Reflect.set(globalThis, REDIS_SYMBOL, redisMock.client);

    const redisInbox = await new RedisStorage().syncDirectMessageInbox({
      username: 'alice',
      peer: 'bob',
      now,
      bannedUsers: new Set(['bannedUser']),
    });
    expect(redisMock.multi.hDel).toHaveBeenCalledWith('dm:unread:alice', 'bob');
    expect(redisInbox.onlineUsers).toEqual([
      { username: 'bob', lastSeen: now - 5_000 },
    ]);
    expect(redisInbox.unreadTotal).toBe(2);
    expect(
      redisInbox.threads.map((t) => [t.peer, t.unreadCount, t.online]),
    ).toEqual([
      ['bob', 0, true],
      ['charlie', 2, false],
    ]);
    expect(redisInbox.messages).toEqual([msg1, msg2]);

    // 2 分钟内重复同步同用户不再写 dm:presence（跳过 hSet / expire，仅 3 条 hGetAll）
    redisMock.multi.hSet.mockClear();
    redisMock.multi.expire.mockClear();
    redisMock.multi.exec.mockResolvedValue([
      { alice: String(now), bob: String(now - 5_000) },
      { bob: JSON.stringify(threadBob) },
      { bob: '0' },
      1,
    ]);
    redisMock.multi.hDel.mockClear();
    await new RedisStorage().syncDirectMessageInbox({
      username: 'alice',
      peer: 'bob',
      now: now + 30_000,
    });
    expect(redisMock.multi.hSet).not.toHaveBeenCalled();
    expect(redisMock.multi.expire).not.toHaveBeenCalled();
    expect(redisMock.multi.hDel).toHaveBeenCalledWith('dm:unread:alice', 'bob');

    // Upstash 自动反序列化对象/数值形态 + 无 peer 拉取收件箱（重置节流以验证完整写路径）
    resetDirectMessagePresenceThrottle();
    const upstashMock = createUpstashMock();
    upstashMock.pipeline.exec.mockResolvedValue([
      1,
      1,
      { alice: now, bob: now - 1_000 },
      { bob: threadBob },
      { bob: 4 },
    ]);
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    const upstashInbox = await new UpstashRedisStorage().syncDirectMessageInbox(
      {
        username: 'alice',
        now,
      },
    );
    expect(upstashInbox.onlineUsers).toEqual([
      { username: 'bob', lastSeen: now - 1_000 },
    ]);
    expect(upstashInbox.unreadTotal).toBe(4);
    expect(upstashInbox.messages).toBeUndefined();
  });

  it('lite 模式无未读时跳过在线表和会话表，心跳节流期内仅 1 次 hgetall', async () => {
    const now = 1_700_000_300_000;
    const upstashMock = createUpstashMock();
    upstashMock.pipeline.exec.mockResolvedValueOnce([1, 1, {}]);
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    const storage = new UpstashRedisStorage();
    const first = await storage.syncDirectMessageInbox({
      username: 'alice',
      now,
      lite: true,
    });
    expect(first).toEqual({
      me: 'alice',
      unreadTotal: 0,
      onlineUsers: [],
      threads: [],
      lite: true,
    });
    expect(upstashMock.pipeline.hgetall).toHaveBeenCalledTimes(1);
    expect(upstashMock.pipeline.hgetall).toHaveBeenCalledWith(
      'dm:unread:alice',
    );

    // 45 秒后再次轮询：无心跳写入，仅执行单次 hgetall
    upstashMock.pipeline.exec.mockClear();
    upstashMock.client.hgetall.mockResolvedValueOnce({});
    const second = await storage.syncDirectMessageInbox({
      username: 'alice',
      now: now + 45_000,
      lite: true,
    });
    expect(second.unreadTotal).toBe(0);
    expect(upstashMock.client.pipeline).toHaveBeenCalledTimes(1);
    expect(upstashMock.client.hgetall).toHaveBeenCalledWith('dm:unread:alice');

    // 收到未读后：仅补读 dm:threads:alice 返回提醒摘要，不读 dm:presence
    upstashMock.client.hgetall
      .mockResolvedValueOnce({ bob: 2 })
      .mockResolvedValueOnce({
        bob: {
          peer: 'bob',
          lastMessage: '在吗？',
          lastSender: 'bob',
          updatedAt: now + 90_000,
        },
      });
    const third = await storage.syncDirectMessageInbox({
      username: 'alice',
      now: now + 90_000,
      lite: true,
    });
    expect(third.unreadTotal).toBe(2);
    expect(third.threads).toHaveLength(1);
    expect(third.threads[0]).toMatchObject({
      peer: 'bob',
      lastMessage: '在吗？',
      unreadCount: 2,
    });
    expect(upstashMock.client.hgetall).toHaveBeenLastCalledWith(
      'dm:threads:alice',
    );
  });

  it('sendDirectMessage 通过单次 pipeline 原子写入消息、双方会话、未读数与在线心跳', async () => {
    const now = 1_700_000_200_000;
    const upstashMock = createUpstashMock();
    Reflect.set(globalThis, UPSTASH_SYMBOL, upstashMock.client);

    const message = await new UpstashRedisStorage().sendDirectMessage({
      from: 'bob',
      to: 'alice',
      content: '晚上一起看片吗',
      replyTo: { id: 'm0', from: 'alice', content: '片荒了' },
      now,
    });

    expect(message).toMatchObject({
      from: 'bob',
      to: 'alice',
      content: '晚上一起看片吗',
      createdAt: now,
      replyTo: { id: 'm0', from: 'alice', content: '片荒了' },
    });
    expect(upstashMock.client.pipeline).toHaveBeenCalledTimes(1);
    expect(upstashMock.pipeline.lpush).toHaveBeenCalledWith(
      'dm:msgs:alice:bob',
      JSON.stringify(message),
    );
    expect(upstashMock.pipeline.ltrim).toHaveBeenCalledWith(
      'dm:msgs:alice:bob',
      0,
      99,
    );
    expect(upstashMock.pipeline.hincrby).toHaveBeenCalledWith(
      'dm:unread:alice',
      'bob',
      1,
    );
    expect(upstashMock.pipeline.hdel).toHaveBeenCalledWith(
      'dm:unread:bob',
      'alice',
    );
  });
});
