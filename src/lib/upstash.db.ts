import { Redis } from '@upstash/redis';

import { KvPipeline, KvStorageBase } from './kv-storage-base.db';
import { isConnectionError } from './storage-shared';

type UpstashBatch = ReturnType<Redis['pipeline']>;

function wrapUpstashPipeline(pipeline: UpstashBatch): KvPipeline {
  const wrapper: KvPipeline = {
    set(key, value) {
      pipeline.set(key, value);
      return wrapper;
    },
    del(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      if (list.length === 0) return wrapper;
      pipeline.del(...list);
      return wrapper;
    },
    hSet(key, field, value) {
      pipeline.hset(key, { [field]: value });
      return wrapper;
    },
    hSetObject(key, values) {
      pipeline.hset(key, values);
      return wrapper;
    },
    hDel(key, fields) {
      const list = Array.isArray(fields) ? fields : [fields];
      if (list.length === 0) return wrapper;
      pipeline.hdel(key, ...list);
      return wrapper;
    },
    hGetAll(key) {
      pipeline.hgetall(key);
      return wrapper;
    },
    hIncrBy(key, field, increment) {
      pipeline.hincrby(key, field, increment);
      return wrapper;
    },
    expire(key, seconds, mode) {
      if (mode) {
        pipeline.expire(key, seconds, mode);
      } else {
        pipeline.expire(key, seconds);
      }
      return wrapper;
    },
    sAdd(key, member) {
      pipeline.sadd(key, member);
      return wrapper;
    },
    sRem(key, member) {
      pipeline.srem(key, member);
      return wrapper;
    },
    zAdd(key, score, member) {
      pipeline.zadd(key, { score, member });
      return wrapper;
    },
    zRem(key, member) {
      pipeline.zrem(key, member);
      return wrapper;
    },
    lRem(key, count, element) {
      pipeline.lrem(key, count, element);
      return wrapper;
    },
    lPush(key, element) {
      pipeline.lpush(key, element);
      return wrapper;
    },
    lTrim(key, start, stop) {
      pipeline.ltrim(key, start, stop);
      return wrapper;
    },
    incr(key) {
      pipeline.incr(key);
      return wrapper;
    },
  };
  return wrapper;
}

// 添加 Upstash Redis 操作重试包装器
async function withRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 3,
): Promise<T> {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await operation();
    } catch (err: unknown) {
      const isLastAttempt = i === maxRetries - 1;

      if (isConnectionError(err, true) && !isLastAttempt) {
        console.error(
          'Error:',
          err instanceof Error ? err.message : String(err),
        );

        await new Promise((resolve) => setTimeout(resolve, 1000 * (i + 1)));
        continue;
      }

      throw err;
    }
  }

  throw new Error('Max retries exceeded');
}

export class UpstashRedisStorage extends KvStorageBase {
  protected readonly clientName = 'Upstash';
  private client: Redis;

  constructor() {
    super();
    this.client = getUpstashRedisClient();
  }

  /**
   * 批量执行一组相互独立的命令（Upstash pipeline 合并为一次 HTTP 往返）。
   * 任一命令失败时整条 pipeline 抛错（默认 keepErrors=false），由 withRetry 统一重试。
   */
  protected async withPipeline<T = unknown>(
    queue: (pipeline: UpstashBatch) => void,
  ): Promise<T[]> {
    const pipeline = this.client.pipeline();
    queue(pipeline);
    return (await withRetry(() => pipeline.exec())) as T[];
  }

  protected async kvScanKeys(pattern: string): Promise<string[]> {
    const keys: string[] = [];
    let cursor = '0';

    do {
      const [nextCursor, batch] = await withRetry(() =>
        this.client.scan(cursor, { match: pattern, count: 100 }),
      );
      cursor = String(nextCursor);
      keys.push(...batch);
    } while (cursor !== '0');

    return keys;
  }

  protected kvPipeline<T = unknown>(
    queue: (pipe: KvPipeline) => void,
  ): Promise<T[]> {
    return this.withPipeline<T>((pipeline) =>
      queue(wrapUpstashPipeline(pipeline)),
    );
  }

  protected async kvTransaction<T = unknown>(
    queue: (pipe: KvPipeline) => void,
  ): Promise<T[]> {
    const multi = this.client.multi();
    queue(wrapUpstashPipeline(multi));
    return (await withRetry(() => multi.exec())) as T[];
  }

  protected kvGet(key: string): Promise<unknown> {
    return withRetry(() => this.client.get(key));
  }

  protected async kvMGet(keys: string[]): Promise<unknown[]> {
    if (keys.length === 0) return [];
    return withRetry(() => this.client.mget<unknown[]>(keys));
  }

  protected async kvSet(key: string, value: string): Promise<void> {
    await withRetry(() => this.client.set(key, value));
  }

  protected async kvSetEx(
    key: string,
    ttlSeconds: number,
    value: string,
  ): Promise<void> {
    await withRetry(() => this.client.setex(key, ttlSeconds, value));
  }

  protected async kvSetNx(key: string, value: string): Promise<boolean> {
    const created = await withRetry(() =>
      this.client.set(key, value, { nx: true }),
    );
    return Boolean(created);
  }

  protected async kvDel(keys: string | string[]): Promise<number> {
    const list = Array.isArray(keys) ? keys : [keys];
    if (list.length === 0) return 0;
    return withRetry(() => this.client.del(...list));
  }

  protected async kvExists(key: string): Promise<boolean> {
    const exists = await withRetry(() => this.client.exists(key));
    return exists === 1;
  }

  protected async kvExpire(key: string, seconds: number): Promise<void> {
    await withRetry(() => this.client.expire(key, seconds));
  }

  protected kvHGet(key: string, field: string): Promise<unknown> {
    return withRetry(() => this.client.hget(key, field));
  }

  protected kvHGetAll(key: string): Promise<Record<string, unknown> | null> {
    return withRetry(() => this.client.hgetall<Record<string, unknown>>(key));
  }

  protected async kvHSet(
    key: string,
    field: string,
    value: string,
  ): Promise<void> {
    await withRetry(() => this.client.hset(key, { [field]: value }));
  }

  protected async kvHDel(key: string, field: string): Promise<void> {
    await withRetry(() => this.client.hdel(key, field));
  }

  protected kvLRange(
    key: string,
    start: number,
    stop: number,
  ): Promise<unknown[]> {
    return withRetry(() => this.client.lrange(key, start, stop));
  }

  protected async kvLRem(
    key: string,
    count: number,
    element: string,
  ): Promise<void> {
    await withRetry(() => this.client.lrem(key, count, element));
  }

  protected async kvSAdd(
    key: string,
    members: string | string[],
  ): Promise<void> {
    const list = Array.isArray(members) ? members : [members];
    if (list.length === 0) return;
    const [first, ...rest] = list;
    await withRetry(() => this.client.sadd(key, first, ...rest));
  }

  protected async kvSMembers(key: string): Promise<string[]> {
    const members = await withRetry(() => this.client.smembers<string[]>(key));
    return members ?? [];
  }

  protected kvZRevRangeWithScores(
    key: string,
    start: number,
    stop: number,
  ): Promise<unknown> {
    return withRetry(() =>
      this.client.zrange(key, start, stop, {
        rev: true,
        withScores: true,
      }),
    );
  }

  protected kvEval(script: string, args: string[]): Promise<unknown> {
    return this.client.eval(script, [], args);
  }
}

// 单例 Upstash Redis 客户端
function getUpstashRedisClient(): Redis {
  const globalKey = Symbol.for('__KLMTV_UPSTASH_REDIS_CLIENT__');
  let client = Reflect.get(globalThis, globalKey) as Redis | undefined;

  if (!client) {
    const upstashUrl = process.env.UPSTASH_URL;
    const upstashToken = process.env.UPSTASH_TOKEN;

    if (!upstashUrl || !upstashToken) {
      throw new Error(
        'UPSTASH_URL and UPSTASH_TOKEN env variables must be set',
      );
    }

    client = new Redis({
      url: upstashUrl,
      token: upstashToken,
      retry: {
        retries: 3,
        backoff: (retryCount: number) =>
          Math.min(1000 * Math.pow(2, retryCount), 30000),
      },
    });

    Reflect.set(globalThis, globalKey, client);
  }

  return client;
}
