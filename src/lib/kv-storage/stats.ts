import type { KvPipeline } from '../kv-storage-base.db';
import {
  aggregateContentStatsFromRecords,
  buildUserPlayStatFromRecords,
} from '../kv-storage-stats';
import { aggregatePlayStats, PlayStatsUserInput } from '../play-stats-shared';
import { LoginStats, normalizeLoginStats } from '../storage-shared';
import type {
  ContentStat,
  PlayRecord,
  PlayStatsResult,
  UserPlayStat,
} from '../types';

/**
 * 用户统计的进程内短缓存（60s，上限 500 条 LRU），写路径主动失效。
 */
export class UserStatsLruCache {
  private entries = new Map<
    string,
    { data: UserPlayStat; timestamp: number }
  >();

  constructor(
    private readonly ttlMs = 60 * 1000,
    private readonly maxSize = 500,
  ) {}

  get(userName: string): UserPlayStat | null {
    const entry = this.entries.get(userName);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > this.ttlMs) {
      this.entries.delete(userName);
      return null;
    }
    return entry.data;
  }

  set(userName: string, stat: UserPlayStat): void {
    if (this.entries.has(userName)) {
      this.entries.delete(userName);
    }
    this.entries.set(userName, {
      data: stat,
      timestamp: Date.now(),
    });
    while (this.entries.size > this.maxSize) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  delete(userName: string): void {
    this.entries.delete(userName);
  }

  clear(): void {
    this.entries.clear();
  }
}

export interface KvStatsOps {
  userStatsCache: UserStatsLruCache;
  prHashKey: (user: string) => string;
  loginStatsKey: (user: string) => string;
  getCache: (key: string) => Promise<unknown>;
  setCache: (key: string, data: unknown, ttl?: number) => Promise<void>;
  deleteCache: (key: string) => Promise<void>;
  getAllUsers: () => Promise<string[]>;
  getAllPlayRecords: (userName: string) => Promise<Record<string, PlayRecord>>;
  kvHGetAll: (key: string) => Promise<Record<string, unknown> | null>;
  kvPipeline: <T = unknown>(queue: (pipe: KvPipeline) => void) => Promise<T[]>;
  parseHashRecords: <T>(
    entries: Record<string, unknown> | null,
  ) => Record<string, T>;
}

export async function getKvUserPlayStatWithRecords(
  ops: KvStatsOps,
  userName: string,
): Promise<{ stat: UserPlayStat; records: PlayRecord[] }> {
  try {
    const [hashRecords, loginStatsStored] = await ops.kvPipeline<Record<
      string,
      unknown
    > | null>((pipe) => {
      pipe.hGetAll(ops.prHashKey(userName));
      pipe.hGetAll(ops.loginStatsKey(userName));
    });

    const playRecords = ops.parseHashRecords<PlayRecord>(hashRecords);
    const records = Object.values(playRecords);
    const loginStats = normalizeLoginStats(
      (loginStatsStored ?? {}) as Partial<LoginStats>,
    );

    const stat = buildUserPlayStatFromRecords(userName, records, loginStats);
    ops.userStatsCache.set(userName, stat);
    return { stat, records };
  } catch (error) {
    console.error(`获取用户 ${userName} 统计失败:`, error);
    throw error;
  }
}

export async function getKvPlayStats(
  ops: KvStatsOps,
): Promise<PlayStatsResult> {
  try {
    const cached = await ops.getCache('play_stats_summary').catch(() => null);
    if (cached) {
      return cached as PlayStatsResult;
    }

    const allUsers = await ops.getAllUsers();
    const USER_STATS_BATCH_SIZE = 8;
    const inputs: PlayStatsUserInput[] = [];

    for (let i = 0; i < allUsers.length; i += USER_STATS_BATCH_SIZE) {
      const batch = allUsers.slice(i, i + USER_STATS_BATCH_SIZE);
      const rows = await Promise.all(
        batch.map(async (username) => {
          const { stat, records } = await getKvUserPlayStatWithRecords(
            ops,
            username,
          );
          return {
            username,
            records,
            loginStats: stat,
          };
        }),
      );
      inputs.push(...rows);
    }

    const result = aggregatePlayStats(inputs);
    await ops
      .setCache('play_stats_summary', result, 1800)
      .catch(() => undefined);
    return result;
  } catch (error) {
    console.error('获取播放统计失败:', error);
    throw error;
  }
}

export async function getKvUserPlayStat(
  ops: KvStatsOps,
  userName: string,
): Promise<UserPlayStat> {
  const cached = ops.userStatsCache.get(userName);
  if (cached) {
    return cached;
  }
  return (await getKvUserPlayStatWithRecords(ops, userName)).stat;
}

export async function getKvContentStats(
  ops: KvStatsOps,
  limit = 10,
): Promise<ContentStat[]> {
  try {
    const allUsers = await ops.getAllUsers();
    // 分批并行收集所有播放记录（串行逐用户 RTT 在隧道环境下代价高）
    const PLAY_RECORDS_BATCH_SIZE = 8;
    const recordsByUsername: Array<[string, Record<string, PlayRecord>]> = [];
    for (let i = 0; i < allUsers.length; i += PLAY_RECORDS_BATCH_SIZE) {
      const batch = allUsers.slice(i, i + PLAY_RECORDS_BATCH_SIZE);
      const batchRecords = await Promise.all(
        batch.map(
          async (username): Promise<[string, Record<string, PlayRecord>]> => [
            username,
            await ops.getAllPlayRecords(username),
          ],
        ),
      );
      recordsByUsername.push(...batchRecords);
    }

    return aggregateContentStatsFromRecords(recordsByUsername, limit);
  } catch (error) {
    console.error('获取内容统计失败:', error);
    return [];
  }
}

export async function updateKvPlayStatistics(ops: KvStatsOps): Promise<void> {
  try {
    await ops.deleteCache('play_stats_summary');
  } catch (error) {
    console.error('更新播放统计失败:', error);
  }
}

export async function updateKvUserLoginStats(
  ops: KvStatsOps,
  userName: string,
  loginTime: number,
  isFirstLogin?: boolean,
): Promise<void> {
  try {
    const loginStatsKey = ops.loginStatsKey(userName);
    const currentRaw = await ops.kvHGetAll(loginStatsKey);
    const currentStats = normalizeLoginStats(
      (currentRaw ?? {}) as Partial<LoginStats>,
    );
    const firstLoginTime =
      isFirstLogin || !currentStats.firstLoginTime
        ? loginTime
        : Math.min(currentStats.firstLoginTime, loginTime);
    const lastLoginTime = Math.max(currentStats.lastLoginTime || 0, loginTime);

    // HINCRBY 与 HSET 相互独立，合并为一次 pipeline 往返
    await ops.kvPipeline((pipe) => {
      pipe.hIncrBy(loginStatsKey, 'loginCount', 1).hSetObject(loginStatsKey, {
        firstLoginTime: String(firstLoginTime),
        lastLoginTime: String(lastLoginTime),
        lastLoginDate: String(lastLoginTime),
      });
    });
    ops.userStatsCache.delete(userName);
  } catch (error) {
    console.error(`更新用户 ${userName} 登入统计失败:`, error);
    throw error;
  }
}
