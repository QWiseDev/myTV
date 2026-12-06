import { createClient, RedisClientType } from 'redis';

import { KvPipeline, KvStorageBase } from './kv-storage-base.db';
import { isConnectionError } from './storage-shared';

// 连接配置接口
export interface RedisConnectionConfig {
  url: string;
  clientName: string; // 用于日志显示，如 "Redis" 或 "Kvrocks"
}

type NodeRedisMulti = ReturnType<RedisClientType['multi']>;

function wrapNodeRedisMulti(multi: NodeRedisMulti): KvPipeline {
  const wrapper: KvPipeline = {
    set(key, value) {
      multi.set(key, value);
      return wrapper;
    },
    del(keys) {
      if (Array.isArray(keys) && keys.length === 0) return wrapper;
      multi.del(keys);
      return wrapper;
    },
    hSet(key, field, value) {
      multi.hSet(key, field, value);
      return wrapper;
    },
    hSetObject(key, values) {
      multi.hSet(key, values);
      return wrapper;
    },
    hDel(key, fields) {
      if (Array.isArray(fields) && fields.length === 0) return wrapper;
      multi.hDel(key, fields);
      return wrapper;
    },
    hGetAll(key) {
      multi.hGetAll(key);
      return wrapper;
    },
    hIncrBy(key, field, increment) {
      multi.hIncrBy(key, field, increment);
      return wrapper;
    },
    expire(key, seconds, mode) {
      if (mode) {
        multi.expire(key, seconds, mode);
      } else {
        multi.expire(key, seconds);
      }
      return wrapper;
    },
    sAdd(key, member) {
      multi.sAdd(key, member);
      return wrapper;
    },
    sRem(key, member) {
      multi.sRem(key, member);
      return wrapper;
    },
    zAdd(key, score, member) {
      multi.zAdd(key, { score, value: member });
      return wrapper;
    },
    zRem(key, member) {
      multi.zRem(key, member);
      return wrapper;
    },
    lRem(key, count, element) {
      multi.lRem(key, count, element);
      return wrapper;
    },
    lPush(key, element) {
      multi.lPush(key, element);
      return wrapper;
    },
    lTrim(key, start, stop) {
      multi.lTrim(key, start, stop);
      return wrapper;
    },
    incr(key) {
      multi.incr(key);
      return wrapper;
    },
  };
  return wrapper;
}

// 添加 Redis 操作重试包装器
function createRetryWrapper(getClient: () => RedisClientType) {
  return async function withRetry<T>(
    operation: () => Promise<T>,
    maxRetries = 3,
  ): Promise<T> {
    for (let i = 0; i < maxRetries; i++) {
      try {
        return await operation();
      } catch (err: unknown) {
        const isLastAttempt = i === maxRetries - 1;

        if (isConnectionError(err) && !isLastAttempt) {
          console.error(
            'Error:',
            err instanceof Error ? err.message : String(err),
          );

          await new Promise((resolve) => setTimeout(resolve, 1000 * (i + 1)));

          try {
            const client = getClient();
            if (!client.isOpen) {
              await client.connect();
            }
          } catch (reconnectErr) {
            console.error('Failed to reconnect:', reconnectErr);
          }

          continue;
        }

        throw err;
      }
    }

    throw new Error('Max retries exceeded');
  };
}

// 创建客户端的工厂函数
export function createRedisClient(
  config: RedisConnectionConfig,
  globalSymbol: symbol,
): RedisClientType {
  let client = Reflect.get(globalThis, globalSymbol) as
    | RedisClientType
    | undefined;

  if (!client) {
    if (!config.url) {
      throw new Error(`${config.clientName}_URL env variable not set`);
    }

    client = createClient({
      url: config.url,
      socket: {
        // 重连策略：指数退避，最大30秒
        reconnectStrategy: (retries: number) => {
          if (retries > 10) {
            console.error(
              `${config.clientName} max reconnection attempts exceeded`,
            );
            return false;
          }
          return Math.min(1000 * Math.pow(2, retries), 30000);
        },
        connectTimeout: 10000,
        noDelay: true,
      },
      pingInterval: 30000,
    });

    client.on('error', (err) => {
      console.error(`${config.clientName} client error:`, err);
    });

    // 单次初始连接：后续断线重连交由 node-redis 内置 socket.reconnectStrategy 指数退避处理，
    // 不再额外起无限 setTimeout 循环，避免故障期重连风暴或阻塞进程/测试退出
    void client.connect().catch((err) => {
      console.error(`${config.clientName} initial connection failed:`, err);
    });

    Reflect.set(globalThis, globalSymbol, client);
  }

  return client;
}

// 抽象基类，承载 node-redis（Redis / Kvrocks）连接管理与 KV 原语适配
export abstract class BaseRedisStorage extends KvStorageBase {
  protected client: RedisClientType;
  protected config: RedisConnectionConfig;
  protected readonly clientName: string;
  protected withRetry: <T>(
    operation: () => Promise<T>,
    maxRetries?: number,
  ) => Promise<T>;

  // EXPIRE NX 支持探测（redis ≥7.0 / kvrocks 视版本可能不支持），false 时走两步回退逻辑
  private expireNxUsable: boolean | null = null;

  constructor(config: RedisConnectionConfig, globalSymbol: symbol) {
    super();
    this.config = config;
    this.clientName = config.clientName;
    this.client = createRedisClient(config, globalSymbol);
    this.withRetry = createRetryWrapper(() => this.client);
  }

  /**
   * 批量执行一组相互独立的命令（node-redis multi 即 pipeline，服务端原子执行）。
   * 整条 pipeline 作为一个重试单元：连接类错误时整条重试是安全的（MULTI/EXEC 原子）。
   */
  protected async withPipeline<T = unknown>(
    queue: (multi: NodeRedisMulti) => void,
  ): Promise<T[]> {
    const multi = this.client.multi();
    queue(multi);
    return (await this.withRetry(() => multi.exec())) as T[];
  }

  protected async kvScanKeys(pattern: string): Promise<string[]> {
    const keys: string[] = [];
    let cursor = '0';

    do {
      const reply = (await this.withRetry(() =>
        this.client.sendCommand([
          'SCAN',
          cursor,
          'MATCH',
          pattern,
          'COUNT',
          '100',
        ]),
      )) as [string, string[]];

      cursor = String(reply[0]);
      keys.push(...reply[1]);
    } while (cursor !== '0');

    return keys;
  }

  protected kvPipeline<T = unknown>(
    queue: (pipe: KvPipeline) => void,
  ): Promise<T[]> {
    return this.withPipeline<T>((multi) => queue(wrapNodeRedisMulti(multi)));
  }

  protected kvTransaction<T = unknown>(
    queue: (pipe: KvPipeline) => void,
  ): Promise<T[]> {
    return this.kvPipeline<T>(queue);
  }

  protected kvGet(key: string): Promise<unknown> {
    return this.withRetry(() => this.client.get(key));
  }

  protected async kvMGet(keys: string[]): Promise<unknown[]> {
    if (keys.length === 0) return [];
    return this.withRetry(() => this.client.mGet(keys));
  }

  protected async kvSet(key: string, value: string): Promise<void> {
    await this.withRetry(() => this.client.set(key, value));
  }

  protected async kvSetEx(
    key: string,
    ttlSeconds: number,
    value: string,
  ): Promise<void> {
    await this.withRetry(() => this.client.setEx(key, ttlSeconds, value));
  }

  protected async kvSetNx(key: string, value: string): Promise<boolean> {
    const created = await this.withRetry(() =>
      this.client.set(key, value, { NX: true }),
    );
    return Boolean(created);
  }

  protected async kvDel(keys: string | string[]): Promise<number> {
    if (Array.isArray(keys) && keys.length === 0) return 0;
    return this.withRetry(() => this.client.del(keys));
  }

  protected async kvExists(key: string): Promise<boolean> {
    const exists = await this.withRetry(() => this.client.exists(key));
    return exists === 1;
  }

  protected async kvExpire(key: string, seconds: number): Promise<void> {
    await this.withRetry(() => this.client.expire(key, seconds));
  }

  protected kvHGet(key: string, field: string): Promise<unknown> {
    return this.withRetry(() => this.client.hGet(key, field));
  }

  protected kvHGetAll(key: string): Promise<Record<string, unknown>> {
    return this.withRetry(() => this.client.hGetAll(key));
  }

  protected async kvHSet(
    key: string,
    field: string,
    value: string,
  ): Promise<void> {
    await this.withRetry(() => this.client.hSet(key, field, value));
  }

  protected async kvHDel(key: string, field: string): Promise<void> {
    await this.withRetry(() => this.client.hDel(key, field));
  }

  protected kvLRange(
    key: string,
    start: number,
    stop: number,
  ): Promise<unknown[]> {
    return this.withRetry(() => this.client.lRange(key, start, stop));
  }

  protected async kvLRem(
    key: string,
    count: number,
    element: string,
  ): Promise<void> {
    await this.withRetry(() => this.client.lRem(key, count, element));
  }

  protected async kvSAdd(
    key: string,
    members: string | string[],
  ): Promise<void> {
    if (Array.isArray(members) && members.length === 0) return;
    await this.withRetry(() => this.client.sAdd(key, members));
  }

  protected kvSMembers(key: string): Promise<string[]> {
    return this.withRetry(() => this.client.sMembers(key));
  }

  protected kvZRevRangeWithScores(
    key: string,
    start: number,
    stop: number,
  ): Promise<unknown> {
    return this.withRetry(() =>
      this.client.sendCommand([
        'ZREVRANGE',
        key,
        String(start),
        String(stop),
        'WITHSCORES',
      ]),
    );
  }

  protected kvEval(script: string, args: string[]): Promise<unknown> {
    return this.client.eval(script, { arguments: args });
  }

  protected override async onCacheMissInDev(
    key: string,
    cacheKey: string,
  ): Promise<void> {
    const ttl = await this.withRetry(() => this.client.ttl(cacheKey));
    if (ttl === -1) {
      console.warn(
        `${this.config.clientName} getCache: Key ${key} exists but has no expiration (TTL: -1)`,
      );
    } else if (ttl > 0) {
      console.warn(
        `${this.config.clientName} getCache: Key ${key} exists with TTL ${ttl}s but returned null value`,
      );
    }
  }

  protected override async onCacheSetInDev(
    key: string,
    cacheKey: string,
  ): Promise<void> {
    const setTtl = await this.withRetry(() => this.client.ttl(cacheKey));
    if (setTtl < 0) {
      console.warn(
        `${this.config.clientName} WARNING: TTL not set correctly for ${key}. Got: ${setTtl}`,
      );
    }
  }

  private async incrementRateLimitFallback(
    key: string,
    expireSeconds: number,
    ensureMissingTtl: boolean,
  ): Promise<number> {
    const count = Number(
      await this.withRetry(() => this.client.sendCommand(['INCR', key])),
    );

    if (count === 1) {
      await this.withRetry(() => this.client.expire(key, expireSeconds));
    } else if (ensureMissingTtl) {
      // MULTI/EXEC 内 INCR 可能已执行但 EXPIRE NX 报错，若 key 无 TTL 则补设过期时间防永久残留
      const ttl = await this.withRetry(() => this.client.ttl(key));
      if (ttl === -1) {
        await this.withRetry(() => this.client.expire(key, expireSeconds));
      }
    }

    return count;
  }

  override async incrementRateLimit(
    key: string,
    expireSeconds: number,
  ): Promise<number> {
    if (this.expireNxUsable !== false) {
      try {
        const count = await super.incrementRateLimit(key, expireSeconds);
        this.expireNxUsable = true;
        return count;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // 仅在确认服务端不支持 NX（老版本返回 syntax error / 参数数量或选项不支持）时回退；
        // 其他错误（含连接类）照常抛出，交由调用方/withRetry 处理
        if (
          !/syntax error|unknown command|wrong number of arguments|unsupported/i.test(
            message,
          )
        ) {
          throw error;
        }
        this.expireNxUsable = false;
        console.warn(
          `[${this.config.clientName}] EXPIRE NX 不可用，incrementRateLimit 回退两步逻辑:`,
          message,
        );
        return this.incrementRateLimitFallback(key, expireSeconds, true);
      }
    }

    return this.incrementRateLimitFallback(key, expireSeconds, false);
  }
}
