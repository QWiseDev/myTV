import { AdminConfig } from './admin.types';
import { hashPassword, isPasswordHash, verifyPassword } from './password';
import {
  aggregatePlayStats,
  hasFutureSaveTime,
  PlayStatsUserInput,
} from './play-stats-shared';
import {
  exportStorageBackup,
  publishStorageRestore,
  type StorageBackup,
  type StorageRestore,
} from './storage-backup';
import { parseStorageKey } from './storage-key';
import {
  decodeHashObject,
  decodeHashValue,
  encodeHashObject,
  ensureString,
  ensureStringArray,
  getSlotRankScore,
  LoginStats,
  normalizeLoginStats,
  parseRankMembers,
  SEARCH_HISTORY_LIMIT,
  SLOT_RANK_TYPES,
  slotRankKey,
  SlotUserData,
  slotUserKey,
  slotUsersKey,
  UserAlreadyExistsError,
} from './storage-shared';
import {
  ContentStat,
  EpisodeSkipConfig,
  Favorite,
  IStorage,
  PlayRecord,
  PlayStatsResult,
  UserPlayStat,
} from './types';

const SLOT_BATCH_SIZE = 64;

// 读取后用户可能已重新进入游戏，必须在清理索引的同一脚本内复查数据键。
const PRUNE_EXPIRED_SLOT_USERS = `
local ranks = cjson.decode(ARGV[3])
for i = 4, #ARGV do
  local user = ARGV[i]
  if redis.call('EXISTS', ARGV[1] .. user) == 0 then
    redis.call('SREM', ARGV[2], user)
    for _, rank in ipairs(ranks) do redis.call('ZREM', rank, user) end
  end
end
return 1`;

/**
 * 跨 Redis（node-redis）与 Upstash REST 客户端统一的批量命令构造器。
 * 子类把具体客户端的 pipeline / multi 适配为此接口，基类不依赖具体 SDK 命名差异。
 */
export interface KvPipeline {
  set(key: string, value: string): KvPipeline;
  del(keys: string | string[]): KvPipeline;
  hSet(key: string, field: string, value: string): KvPipeline;
  hSetObject(key: string, values: Record<string, string>): KvPipeline;
  hDel(key: string, fields: string | string[]): KvPipeline;
  hGetAll(key: string): KvPipeline;
  hIncrBy(key: string, field: string, increment: number): KvPipeline;
  expire(key: string, seconds: number, mode?: 'NX'): KvPipeline;
  sAdd(key: string, member: string): KvPipeline;
  sRem(key: string, member: string): KvPipeline;
  zAdd(key: string, score: number, member: string): KvPipeline;
  zRem(key: string, member: string): KvPipeline;
  lRem(key: string, count: number, element: string): KvPipeline;
  lPush(key: string, element: string): KvPipeline;
  lTrim(key: string, start: number, stop: number): KvPipeline;
  incr(key: string): KvPipeline;
}

/**
 * KV 存储公共抽象基类：收口 Redis / Kvrocks / Upstash 共享的 IStorage 业务逻辑。
 * 子类仅需提供底层 KV 原语、pipeline/transaction 封装与连接重试策略。
 */
export abstract class KvStorageBase implements IStorage {
  protected abstract readonly clientName: string;
  protected strictCacheReads = false;
  private cacheProvider?: () => IStorage | null;

  protected get cacheBackend(): IStorage | null {
    const storage = this.cacheProvider?.();
    return storage && storage !== this ? storage : null;
  }

  setCacheStorage(storage: IStorage | null | (() => IStorage)): void {
    this.cacheProvider =
      typeof storage === 'function' ? storage : () => storage;
  }

  // ---------- 子类实现的底层 KV 原语 ----------
  protected abstract kvScanKeys(pattern: string): Promise<string[]>;
  protected abstract kvPipeline<T = unknown>(
    queue: (pipe: KvPipeline) => void,
  ): Promise<T[]>;
  protected abstract kvTransaction<T = unknown>(
    queue: (pipe: KvPipeline) => void,
  ): Promise<T[]>;

  protected abstract kvGet(key: string): Promise<unknown>;
  protected abstract kvMGet(keys: string[]): Promise<unknown[]>;
  protected abstract kvSet(key: string, value: string): Promise<void>;
  protected abstract kvSetEx(
    key: string,
    ttlSeconds: number,
    value: string,
  ): Promise<void>;
  protected abstract kvSetNx(key: string, value: string): Promise<boolean>;
  protected abstract kvDel(keys: string | string[]): Promise<number>;
  protected abstract kvExists(key: string): Promise<boolean>;

  protected abstract kvHGet(key: string, field: string): Promise<unknown>;
  protected abstract kvHGetAll(
    key: string,
  ): Promise<Record<string, unknown> | null>;
  protected abstract kvHSet(
    key: string,
    field: string,
    value: string,
  ): Promise<void>;
  protected abstract kvHDel(key: string, field: string): Promise<void>;

  protected abstract kvLRange(
    key: string,
    start: number,
    stop: number,
  ): Promise<unknown[]>;
  protected abstract kvLRem(
    key: string,
    count: number,
    element: string,
  ): Promise<void>;

  protected abstract kvSAdd(
    key: string,
    members: string | string[],
  ): Promise<void>;
  protected abstract kvSMembers(key: string): Promise<string[]>;

  protected abstract kvZRevRangeWithScores(
    key: string,
    start: number,
    stop: number,
  ): Promise<unknown>;

  protected abstract kvEval(script: string, args: string[]): Promise<unknown>;

  // 开发模式缓存诊断钩子（默认空操作，node-redis 子类按需覆写检查 TTL）
  protected async onCacheMissInDev(
    _key: string,
    _cacheKey: string,
  ): Promise<void> {
    // 默认无额外开销
  }

  protected async onCacheSetInDev(
    _key: string,
    _cacheKey: string,
  ): Promise<void> {
    // 默认无额外开销
  }

  // ---------- 序列化 / 解析工具 ----------
  // 兼容 node-redis 返回 JSON 字符串与 Upstash REST 客户端自动反序列化为对象两种形态
  protected parseStoredObject<T>(value: unknown): T | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    if (typeof value === 'string') {
      try {
        return JSON.parse(value) as T;
      } catch (error) {
        console.warn(
          `${this.clientName} parseStoredObject JSON 解析失败，已忽略脏记录:`,
          error,
        );
        return null;
      }
    }
    return value as T;
  }

  private parseHashRecords<T>(
    raw: Record<string, unknown> | null | undefined,
  ): Record<string, T> {
    if (!raw) {
      return {};
    }
    const result: Record<string, T> = {};
    for (const [key, value] of Object.entries(raw)) {
      const parsed = this.parseStoredObject<T>(value);
      if (parsed) {
        result[key] = parsed;
      }
    }
    return result;
  }

  // ---------- 键名生成 ----------
  private prHashKey(user: string): string {
    return `u:${user}:prh`;
  }

  private favHashKey(user: string): string {
    return `u:${user}:favh`;
  }

  private userPwdKey(user: string): string {
    return `u:${user}:pwd`;
  }

  // 用户名索引 SET：getAllUsers 的 O(1) 读取路径（见 getAllUsers 的惰性回填说明）
  private usersSetKey(): string {
    return 'users';
  }

  private shKey(user: string): string {
    return `u:${user}:sh`;
  }

  private adminConfigKey(): string {
    return 'admin:config';
  }

  private skipHashKey(user: string): string {
    return `u:${user}:skiph`;
  }

  private episodeSkipConfigKey(
    user: string,
    source: string,
    id: string,
  ): string {
    return `u:${user}:episodeskip:${source}+${id}`;
  }

  private cacheKey(key: string): string {
    return `cache:${key}`;
  }

  private loginStatsKey(userName: string): string {
    return `user_login_stats:${userName}`;
  }

  // ---------- 播放记录 ----------
  async getPlayRecord(
    userName: string,
    key: string,
  ): Promise<PlayRecord | null> {
    const hashVal = await this.kvHGet(this.prHashKey(userName), key);
    return this.parseStoredObject<PlayRecord>(hashVal);
  }

  async setPlayRecord(
    userName: string,
    key: string,
    record: PlayRecord,
    replacedKeys?: string[],
  ): Promise<void> {
    const hash = this.prHashKey(userName);
    const serialized = JSON.stringify(record);
    if (replacedKeys?.length) {
      await this.kvTransaction((pipe) => {
        pipe.hSet(hash, key, serialized).hDel(hash, replacedKeys);
      });
    } else {
      await this.kvHSet(hash, key, serialized);
    }
    this.invalidateUserStatsCache(userName);
  }

  async getAllPlayRecords(
    userName: string,
  ): Promise<Record<string, PlayRecord>> {
    const hashRecords = await this.kvHGetAll(this.prHashKey(userName));
    return this.parseHashRecords<PlayRecord>(hashRecords);
  }

  async deletePlayRecord(userName: string, key: string): Promise<void> {
    await this.kvHDel(this.prHashKey(userName), key);
    this.invalidateUserStatsCache(userName);
  }

  async deletePlayRecords(userName: string, keys: string[]): Promise<void> {
    const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
    if (uniqueKeys.length === 0) return;

    const hash = this.prHashKey(userName);
    if (uniqueKeys.length === 1) {
      await this.kvHDel(hash, uniqueKeys[0]);
    } else {
      await this.kvTransaction((pipe) => {
        pipe.hDel(hash, uniqueKeys);
      });
    }
    this.invalidateUserStatsCache(userName);
  }

  async clearAllPlayRecords(userName: string): Promise<void> {
    await this.kvDel(this.prHashKey(userName));
    this.invalidateUserStatsCache(userName);
  }

  // ---------- 收藏 ----------
  async clearAllFavorites(userName: string): Promise<void> {
    await this.kvDel(this.favHashKey(userName));
  }

  async getFavorite(userName: string, key: string): Promise<Favorite | null> {
    const hashVal = await this.kvHGet(this.favHashKey(userName), key);
    return this.parseStoredObject<Favorite>(hashVal);
  }

  async setFavorite(
    userName: string,
    key: string,
    favorite: Favorite,
  ): Promise<void> {
    await this.kvHSet(this.favHashKey(userName), key, JSON.stringify(favorite));
  }

  async getAllFavorites(userName: string): Promise<Record<string, Favorite>> {
    const hashFavorites = await this.kvHGetAll(this.favHashKey(userName));
    return this.parseHashRecords<Favorite>(hashFavorites);
  }

  async deleteFavorite(userName: string, key: string): Promise<void> {
    await this.kvHDel(this.favHashKey(userName), key);
  }

  // ---------- 用户注册 / 登录 ----------
  async registerUser(userName: string, password: string): Promise<void> {
    const storedPassword = isPasswordHash(password)
      ? password
      : await hashPassword(password);
    // 原子 SET NX：防止并发注册同名账号静默覆写密码
    const created = await this.kvSetNx(
      this.userPwdKey(userName),
      storedPassword,
    );
    if (!created) {
      throw new UserAlreadyExistsError(userName);
    }
    await this.kvSAdd(this.usersSetKey(), userName);
  }

  async verifyUser(userName: string, password: string): Promise<boolean> {
    const stored = await this.kvGet(this.userPwdKey(userName));
    if (stored === null || stored === undefined) return false;
    const { valid, needsRehash } = await verifyPassword(
      password,
      ensureString(stored),
    );
    if (valid && needsRehash) {
      this.changePassword(userName, password).catch(() => undefined);
    }
    return valid;
  }

  async checkUserExist(userName: string): Promise<boolean> {
    return this.kvExists(this.userPwdKey(userName));
  }

  async changePassword(userName: string, newPassword: string): Promise<void> {
    const storedPassword = isPasswordHash(newPassword)
      ? newPassword
      : await hashPassword(newPassword);
    // 顺带补进用户索引以防索引漂移
    await this.kvPipeline((pipe) => {
      pipe
        .set(this.userPwdKey(userName), storedPassword)
        .sAdd(this.usersSetKey(), userName);
    });
  }

  async deleteUser(userName: string): Promise<void> {
    // episodeskip 为一剧一 key，需要 SCAN 后一并删除；其余均为整键删除
    const episodeSkipKeys = await this.kvScanKeys(
      `u:${userName}:episodeskip:*`,
    );

    await this.kvPipeline((pipe) => {
      pipe
        .del([
          this.userPwdKey(userName),
          this.shKey(userName),
          this.prHashKey(userName),
          this.favHashKey(userName),
          this.skipHashKey(userName),
          this.loginStatsKey(userName),
          // 老虎机数据（确保排行榜与用户集合不残留）
          slotUserKey(userName),
        ])
        .sRem(slotUsersKey(), userName)
        .sRem(this.usersSetKey(), userName);
      for (const rankType of SLOT_RANK_TYPES) {
        pipe.zRem(slotRankKey(rankType), userName);
      }
      for (const key of episodeSkipKeys) {
        pipe.del(key);
      }
    });
    this.invalidateUserStatsCache(userName);
  }

  // ---------- 搜索历史 ----------
  async getSearchHistory(userName: string): Promise<string[]> {
    const result = await this.kvLRange(this.shKey(userName), 0, -1);
    return ensureStringArray(result);
  }

  async addSearchHistory(userName: string, keyword: string): Promise<void> {
    const key = this.shKey(userName);
    const normalized = ensureString(keyword);
    // 去重 → 插入到最前 → 限制最大长度，合并为一次 pipeline 往返
    await this.kvPipeline((pipe) => {
      pipe
        .lRem(key, 0, normalized)
        .lPush(key, normalized)
        .lTrim(key, 0, SEARCH_HISTORY_LIMIT - 1);
    });
  }

  async deleteSearchHistory(userName: string, keyword?: string): Promise<void> {
    const key = this.shKey(userName);
    if (keyword) {
      await this.kvLRem(key, 0, ensureString(keyword));
    } else {
      await this.kvDel(key);
    }
  }

  // ---------- 获取全部用户 ----------
  async getAllUsers(): Promise<string[]> {
    // 优先走用户索引 SET（SMEMBERS 1 RTT）。
    // 索引为空时惰性回填一次（兼容存量部署）：SCAN u:*:pwd 重建并持久化。
    const members = await this.kvSMembers(this.usersSetKey());
    if (members.length > 0) {
      return members.map(ensureString);
    }

    const keys = await this.kvScanKeys('u:*:pwd');
    const users = keys
      .map((k) => {
        const match = k.match(/^u:(.+?):pwd$/);
        return match ? ensureString(match[1]) : undefined;
      })
      .filter((u): u is string => typeof u === 'string');

    if (users.length > 0) {
      await this.kvSAdd(this.usersSetKey(), users);
    }
    return users;
  }

  // 节点配置和调度状态独立于普通缓存，清理 cache:* 时保留。
  async readDeploymentValue<T>(name: string): Promise<T | null> {
    return this.parseStoredObject<T>(await this.kvGet('deployment:' + name));
  }

  async readDeploymentHash<T>(name: string) {
    const entries = await this.kvHGetAll('deployment:' + name);
    return this.parseHashRecords<T>(entries);
  }

  async writeDeploymentField(name: string, field: string, data: unknown) {
    await this.kvHSet(
      'deployment:' + name,
      field,
      JSON.stringify(name === 'errors' ? { reason: data } : data),
    );
  }

  async commitSnapshot(
    key: string,
    pointer: { version: number; manifest: string; count: number },
    version: number,
  ) {
    return (
      Number(
        await this.kvEval(
          `local raw = redis.call('GET','deployment:config')
       if not raw or cjson.decode(raw).version ~= tonumber(ARGV[1]) then return 0 end
       local previous = redis.call('HGET','deployment:snapshots',ARGV[2])
       if previous and cjson.decode(previous).version >= tonumber(ARGV[3]) then return 0 end
       redis.call('HSET','deployment:snapshots',ARGV[2],ARGV[4])
       return 1`,
          [
            String(version),
            key,
            String(pointer.version),
            JSON.stringify(pointer),
          ],
        ),
      ) === 1
    );
  }

  async updateDeployment(version: number, data: unknown) {
    return (
      Number(
        await this.kvEval(
          `local raw = redis.call('GET', ARGV[1])
       local version = raw and cjson.decode(raw).version or 0
       if version ~= tonumber(ARGV[2]) then return 0 end
       redis.call('SET', ARGV[1], ARGV[3])
       return 1`,
          ['deployment:config', String(version), JSON.stringify(data)],
        ),
      ) === 1
    );
  }

  async lease(
    name: string,
    holder: string,
    seconds: number,
    action: 'claim' | 'extend' | 'release',
  ) {
    return (
      Number(
        await this.kvEval(
          `local key,holder = ARGV[1],ARGV[2]
       if ARGV[4]=='claim' then
         if redis.call('SET',key,holder,'NX','EX',ARGV[3]) then return 1 end
         return 0
       end
       if redis.call('GET',key) ~= holder then return 0 end
       if ARGV[4]=='release' then return redis.call('DEL',key) end
       return redis.call('EXPIRE',key,ARGV[3])`,
          ['deployment:lease:' + name, holder, String(seconds), action],
        ),
      ) === 1
    );
  }

  // ---------- 管理员配置 ----------
  async getAdminConfig(): Promise<AdminConfig | null> {
    const val = await this.kvGet(this.adminConfigKey());
    return this.parseStoredObject<AdminConfig>(val);
  }

  async setAdminConfig(config: AdminConfig): Promise<void> {
    await this.kvSet(this.adminConfigKey(), JSON.stringify(config));
  }

  // 比较原始 JSON，避免 Lua 重新编码改变空数组或精度。
  async compareAndSetAdminConfig(expected: string | null, config: AdminConfig) {
    const result = await this.kvEval(
      `local current = redis.call('GET', ARGV[1])
       if (current or '') ~= ARGV[2] then return 0 end
       redis.call('SET', ARGV[1], ARGV[3])
       return 1`,
      [this.adminConfigKey(), expected ?? '', JSON.stringify(config)],
    );
    return Number(result) === 1;
  }

  // ---------- 跳过片头片尾配置 ----------
  async getSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<EpisodeSkipConfig | null> {
    const field = `${source}+${id}`;
    const hashVal = await this.kvHGet(this.skipHashKey(userName), field);
    return this.parseStoredObject<EpisodeSkipConfig>(hashVal);
  }

  async setSkipConfig(
    userName: string,
    source: string,
    id: string,
    config: EpisodeSkipConfig,
  ): Promise<void> {
    await this.kvHSet(
      this.skipHashKey(userName),
      `${source}+${id}`,
      JSON.stringify(config),
    );
  }

  async deleteSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<void> {
    await this.kvHDel(this.skipHashKey(userName), `${source}+${id}`);
  }

  async getAllSkipConfigs(
    userName: string,
  ): Promise<{ [key: string]: EpisodeSkipConfig }> {
    const hashConfigs = await this.kvHGetAll(this.skipHashKey(userName));
    return this.parseHashRecords<EpisodeSkipConfig>(hashConfigs);
  }

  async clearAllSkipConfigs(userName: string): Promise<void> {
    await this.kvDel(this.skipHashKey(userName));
  }

  // ---------- 剧集跳过配置（新版，多片段支持）----------
  async getEpisodeSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<EpisodeSkipConfig | null> {
    const val = await this.kvGet(
      this.episodeSkipConfigKey(userName, source, id),
    );
    return this.parseStoredObject<EpisodeSkipConfig>(val);
  }

  async saveEpisodeSkipConfig(
    userName: string,
    source: string,
    id: string,
    config: EpisodeSkipConfig,
  ): Promise<void> {
    await this.kvSet(
      this.episodeSkipConfigKey(userName, source, id),
      JSON.stringify(config),
    );
  }

  async deleteEpisodeSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<void> {
    await this.kvDel(this.episodeSkipConfigKey(userName, source, id));
  }

  async getAllEpisodeSkipConfigs(
    userName: string,
  ): Promise<{ [key: string]: EpisodeSkipConfig }> {
    const pattern = `u:${userName}:episodeskip:*`;
    const keys = await this.kvScanKeys(pattern);

    if (keys.length === 0) {
      return {};
    }

    const configs: { [key: string]: EpisodeSkipConfig } = {};
    const values = await this.kvMGet(keys);

    keys.forEach((key, index) => {
      const parsed = this.parseStoredObject<EpisodeSkipConfig>(values[index]);
      if (parsed) {
        const match = key.match(/^u:.+?:episodeskip:(.+)$/);
        if (match) {
          configs[match[1]] = parsed;
        }
      }
    });

    return configs;
  }

  // ---------- 数据备份与恢复 ----------
  exportBackup(): Promise<StorageBackup> {
    return exportStorageBackup((script, args) => this.kvEval(script, args));
  }

  async restoreBackup(restore: StorageRestore): Promise<void> {
    await publishStorageRestore(
      (script, args) => this.kvEval(script, args),
      restore,
    );
    await this.deleteCache('play_stats_summary').catch(() => undefined);
    this.clearUserStatsCache();
  }

  // ---------- 通用缓存方法 ----------
  async getCache(key: string): Promise<unknown> {
    if (this.cacheBackend) return this.cacheBackend.getCache(key);
    try {
      const cacheKey = this.cacheKey(key);
      const val = await this.kvGet(cacheKey);

      if (val === null || val === undefined || val === '') {
        if (process.env.NODE_ENV === 'development') {
          await this.onCacheMissInDev(key, cacheKey);
        }
        return null;
      }

      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) {
          console.error(
            `${this.clientName} returned HTML instead of JSON. Connection issue detected.`,
          );
          return null;
        }

        try {
          return JSON.parse(val) as unknown;
        } catch (parseError) {
          console.warn(
            `${this.clientName} JSON解析失败，返回原字符串 (key: ${key}):`,
            parseError,
          );
          return val;
        }
      }

      return val;
    } catch (error) {
      if (this.strictCacheReads) throw error;
      console.error(`${this.clientName} getCache error (key: ${key}):`, error);
      return null;
    }
  }

  async setCache(
    key: string,
    data: unknown,
    expireSeconds?: number,
  ): Promise<void> {
    if (this.cacheBackend) {
      return this.cacheBackend.setCache(key, data, expireSeconds);
    }
    try {
      const cacheKey = this.cacheKey(key);
      const value = JSON.stringify(data);

      if (expireSeconds !== undefined) {
        if (expireSeconds <= 0) {
          const error = new Error(
            `${this.clientName} Invalid TTL: ${expireSeconds} seconds. TTL must be positive.`,
          );
          console.error(error.message);
          throw error;
        }

        // Kvrocks 兼容性：确保 TTL 是整数
        const ttl = Math.floor(expireSeconds);
        if (ttl !== expireSeconds) {
          console.warn(
            `${this.clientName} TTL rounded from ${expireSeconds} to ${ttl} seconds`,
          );
        }

        await this.kvSetEx(cacheKey, ttl, value);

        if (process.env.NODE_ENV === 'development') {
          await this.onCacheSetInDev(key, cacheKey);
        }
      } else {
        await this.kvSet(cacheKey, value);
      }
    } catch (error) {
      console.error(`${this.clientName} setCache error (key: ${key}):`, error);
      throw error;
    }
  }

  async deleteCache(key: string): Promise<void> {
    if (this.cacheBackend) return this.cacheBackend.deleteCache(key);
    await this.kvDel(this.cacheKey(key));
  }

  // ---------- 通用缓存 hash 聚合 ----------
  async getCacheHash(
    key: string,
    strict = false,
  ): Promise<Record<string, unknown>> {
    if (this.cacheBackend) {
      return this.cacheBackend.getCacheHash?.(key) ?? {};
    }
    try {
      const all = await this.kvHGetAll(this.cacheKey(key));
      if (!all || Object.keys(all).length === 0) return {};
      return decodeHashObject(all);
    } catch (error) {
      if (this.strictCacheReads) throw error;
      console.error(
        `${this.clientName} getCacheHash error (key: ${key}):`,
        error,
      );
      if (strict) throw error;
      return {};
    }
  }

  async getCacheHashField(key: string, field: string): Promise<unknown> {
    if (this.cacheBackend) {
      return (await this.cacheBackend.getCacheHashField?.(key, field)) ?? null;
    }
    try {
      const val = await this.kvHGet(this.cacheKey(key), field);
      if (val === null || val === undefined) return null;
      return decodeHashValue(val);
    } catch (error) {
      if (this.strictCacheReads) throw error;
      console.error(
        `${this.clientName} getCacheHashField error (key: ${key}, field: ${field}):`,
        error,
      );
      return null;
    }
  }

  async setCacheHashField(
    key: string,
    field: string,
    data: unknown,
    expireSeconds?: number,
  ): Promise<void> {
    if (this.cacheBackend) {
      await this.cacheBackend.setCacheHashField?.(
        key,
        field,
        data,
        expireSeconds,
      );
      return;
    }
    try {
      const cacheKey = this.cacheKey(key);
      const value = JSON.stringify(data);
      if (!expireSeconds || expireSeconds <= 0) {
        await this.kvHSet(cacheKey, field, value);
        return;
      }
      await this.kvPipeline((pipe) => {
        pipe
          .hSet(cacheKey, field, value)
          .expire(cacheKey, Math.floor(expireSeconds));
      });
    } catch (error) {
      console.error(
        `${this.clientName} setCacheHashField error (key: ${key}, field: ${field}):`,
        error,
      );
      throw error;
    }
  }

  async deleteCacheHashField(key: string, field: string): Promise<void> {
    if (this.cacheBackend) {
      await this.cacheBackend.deleteCacheHashField?.(key, field);
      return;
    }
    await this.kvHDel(this.cacheKey(key), field);
  }

  // 每页只返回键名和数据长度，避免后台统计下载整份列表与直播节目单。
  async sampleCacheSizes() {
    const result = new Map<string, number>();
    let cursor = '0';
    // SCAN 的 COUNT 仅是提示，同时限制扫描页数与样本量。
    for (let page = 0; page < 10 && result.size < 500; page++) {
      const [next, entries] = (await this.kvEval(
        `local page = redis.call('SCAN', ARGV[1], 'MATCH', 'cache:*', 'COUNT', 100)
         local entries = {}
         for _, key in ipairs(page[2]) do
           if #entries >= tonumber(ARGV[2]) then break end
           local kind = redis.call('TYPE', key).ok
           if kind == 'string' then
             table.insert(entries, {key, redis.call('STRLEN', key)})
           elseif kind == 'hash' then
             local sample = redis.call('HSCAN', key, '0', 'COUNT', 10)[2]
             local bytes = 0
             for _, value in ipairs(sample) do bytes = bytes + #value end
             if #sample > 0 then
               table.insert(entries, {key, math.floor(bytes * 2 * redis.call('HLEN', key) / #sample)})
             end
           end
         end
         return {page[1], entries}`,
        [cursor, String(500 - result.size)],
      )) as [string, [string, number][]];
      for (const [key, bytes] of entries) result.set(key, Number(bytes));
      cursor = String(next);
      if (cursor === '0') break;
    }
    return result;
  }

  // 在同一页扫描中检查并删除过期项，避免客户端拉回整张 Hash 后误删刚刚刷新的条目。
  async pruneListCache(key: string, owners: string[], cutoff: number) {
    let cursor = '0';
    const allowed = JSON.stringify(owners);
    do {
      cursor = String(
        await this.kvEval(
          `local active = {}
         for _, name in ipairs(cjson.decode(ARGV[3])) do active[name] = true end
         local page = redis.call('HSCAN', ARGV[1], ARGV[2], 'COUNT', 32)
         local expired = {}
         for i = 1, #page[2], 2 do
           local field = page[2][i]
           local owner = field:match('^[^|]+')
           local ok, entry = pcall(cjson.decode, page[2][i+1])
           local fresh = ok and type(entry) == 'table' and tonumber(entry.freshUntil)
           if not active[owner] or not fresh or fresh < tonumber(ARGV[4]) then
             table.insert(expired, field)
           end
         end
         if #expired > 0 then redis.call('HDEL', ARGV[1], unpack(expired)) end
         return page[1]`,
          [this.cacheKey(key), cursor, allowed, String(cutoff)],
        ),
      );
    } while (cursor !== '0');
  }

  async keys(pattern: string): Promise<string[]> {
    if (pattern.startsWith('cache:') && this.cacheBackend) {
      return this.cacheBackend.keys(pattern);
    }
    try {
      return await this.kvScanKeys(pattern);
    } catch (error) {
      console.error(
        `${this.clientName} keys error (pattern: ${pattern}):`,
        error,
      );
      return [];
    }
  }

  async clearCacheByPrefix(prefix: string): Promise<number> {
    if (!prefix) return 0;
    if (this.cacheBackend) return this.cacheBackend.clearCacheByPrefix(prefix);
    const keys = await this.kvScanKeys(`cache:${prefix}*`);
    const batchSize = 500;
    let removed = 0;
    for (let offset = 0; offset < keys.length; offset += batchSize) {
      const batch = keys.slice(offset, offset + batchSize);
      removed += await this.kvDel(batch);
    }
    return removed;
  }

  // ---------- 老虎机业务结构化能力 ----------
  async getSlotUserData(userName: string): Promise<SlotUserData | null> {
    const hashData = await this.kvHGetAll(slotUserKey(userName));
    return hashData && Object.keys(hashData).length > 0
      ? decodeHashObject(hashData)
      : null;
  }

  async setSlotUserData(
    userName: string,
    data: SlotUserData,
    expireSeconds = 86400 * 30,
  ): Promise<void> {
    // HSET + EXPIRE + SADD + 3×ZADD 合并为一次 pipeline 往返
    await this.kvPipeline((pipe) => {
      pipe
        .hSetObject(slotUserKey(userName), encodeHashObject(data))
        .expire(slotUserKey(userName), expireSeconds)
        .sAdd(slotUsersKey(), userName);
      for (const rankType of SLOT_RANK_TYPES) {
        pipe.zAdd(
          slotRankKey(rankType),
          getSlotRankScore(data, rankType),
          userName,
        );
      }
    });
  }

  private async getSlotUsersBatched(
    userNames: string[],
  ): Promise<Array<SlotUserData & { username: string }>> {
    const result: Array<SlotUserData & { username: string }> = [];
    const expired: string[] = [];
    for (let i = 0; i < userNames.length; i += SLOT_BATCH_SIZE) {
      const batch = userNames.slice(i, i + SLOT_BATCH_SIZE);
      const hashDatas = await this.kvPipeline<Record<string, unknown> | null>(
        (pipe) => {
          for (const userName of batch) {
            pipe.hGetAll(slotUserKey(userName));
          }
        },
      );

      batch.forEach((userName, index) => {
        const hashData = hashDatas?.[index];
        if (hashData && Object.keys(hashData).length > 0) {
          result.push({ username: userName, ...decodeHashObject(hashData) });
        } else {
          expired.push(userName);
        }
      });
    }
    await this.pruneExpiredSlotUsers(expired);
    return result;
  }

  private async pruneExpiredSlotUsers(expired: string[]) {
    for (let i = 0; i < expired.length; i += SLOT_BATCH_SIZE) {
      try {
        await this.kvEval(PRUNE_EXPIRED_SLOT_USERS, [
          slotUserKey(''),
          slotUsersKey(),
          JSON.stringify(SLOT_RANK_TYPES.map(slotRankKey)),
          ...expired.slice(i, i + SLOT_BATCH_SIZE),
        ]);
      } catch {
        // 只读实例或不支持脚本的后端仍可正常返回排行。
        return;
      }
    }
  }

  async listSlotUsers(): Promise<Array<SlotUserData & { username: string }>> {
    const users = await this.kvSMembers(slotUsersKey());
    return this.getSlotUsersBatched(users);
  }

  async getSlotLeaderboard(
    type = 'coins',
    limit = 10,
  ): Promise<Array<SlotUserData & { username: string }>> {
    const rankType = SLOT_RANK_TYPES.includes(type) ? type : 'coins';
    const key = slotRankKey(rankType);
    const count = Math.max(1, limit);
    // 清理后名次会前移，重新取榜首，避免并发清理时按偏移量翻页漏人。
    // 逐轮扩大候选范围，脚本不可用时也能跳过失效成员。
    for (let size = count; ; size *= 2) {
      const raw = await this.kvZRevRangeWithScores(key, 0, size - 1);
      const members = parseRankMembers(raw);
      const result = await this.getSlotUsersBatched(members);
      if (result.length >= count || members.length < size)
        return result.slice(0, count);
    }
  }

  // ---------- 限流 ----------
  // 原子检查滑动窗口并计数，拒绝请求不延长锁定。
  async rateWindow(
    key: string,
    action: 'consume' | 'peek' | 'reset',
    limit: number,
    windowMs: number,
  ) {
    const result = await this.kvEval(
      `local key, action = ARGV[1], ARGV[2]
       local limit, window, now = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
       if action == 'reset' then redis.call('DEL', key) return 0 end
       redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
       if redis.call('ZCARD', key) >= limit then
         local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
         return math.max(1, tonumber(oldest[2]) + window - now)
       end
       if action == 'consume' then
         redis.call('ZADD', key, now, ARGV[6])
         redis.call('PEXPIRE', key, window)
       end
       return 0`,
      [
        'rate:window:' + key,
        action,
        String(limit),
        String(windowMs),
        String(Date.now()),
        crypto.randomUUID(),
      ],
    );
    return Math.ceil(Number(result) / 1000);
  }

  async incrementRateLimit(
    key: string,
    expireSeconds: number,
  ): Promise<number> {
    if (this.cacheBackend) {
      const count = await this.cacheBackend.incrementRateLimit(
        key,
        expireSeconds,
      );
      return Number(count);
    }
    // INCR + EXPIRE NX 合并为一次 pipeline 往返：NX 仅在 key 无 TTL 时设置，
    // 保持固定窗口语义并顺带为历史无 TTL key 补设过期时间
    const [count] = await this.kvPipeline<number>((pipe) => {
      pipe.incr(key).expire(key, expireSeconds, 'NX');
    });
    return Number(count);
  }

  // ---------- 播放统计相关 ----------
  // 用户统计的进程内短缓存（60s，上限 500 条 LRU），写路径主动失效
  private userStatsCache = new Map<
    string,
    { data: UserPlayStat; timestamp: number }
  >();
  private static readonly USER_STATS_CACHE_TTL = 60 * 1000;
  private static readonly USER_STATS_CACHE_MAX_SIZE = 500;

  private readUserStatsCache(userName: string): UserPlayStat | null {
    const entry = this.userStatsCache.get(userName);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > KvStorageBase.USER_STATS_CACHE_TTL) {
      this.userStatsCache.delete(userName);
      return null;
    }
    return entry.data;
  }

  private writeUserStatsCache(userName: string, stat: UserPlayStat): void {
    if (this.userStatsCache.has(userName)) {
      this.userStatsCache.delete(userName);
    }
    this.userStatsCache.set(userName, {
      data: stat,
      timestamp: Date.now(),
    });
    while (this.userStatsCache.size > KvStorageBase.USER_STATS_CACHE_MAX_SIZE) {
      const oldestKey = this.userStatsCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.userStatsCache.delete(oldestKey);
    }
  }

  protected invalidateUserStatsCache(userName: string): void {
    this.userStatsCache.delete(userName);
  }

  protected clearUserStatsCache(): void {
    this.userStatsCache.clear();
  }

  async getPlayStats(): Promise<PlayStatsResult> {
    try {
      const cached = await this.getCache('play_stats_summary').catch(
        () => null,
      );
      if (cached) {
        return cached as PlayStatsResult;
      }

      const allUsers = await this.getAllUsers();
      const USER_STATS_BATCH_SIZE = 8;
      const inputs: PlayStatsUserInput[] = [];

      for (let i = 0; i < allUsers.length; i += USER_STATS_BATCH_SIZE) {
        const batch = allUsers.slice(i, i + USER_STATS_BATCH_SIZE);
        const rows = await Promise.all(
          batch.map(async (username) => {
            const { stat, records } =
              await this.getUserPlayStatWithRecords(username);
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
      await this.setCache('play_stats_summary', result, 1800).catch(
        () => undefined,
      );
      return result;
    } catch (error) {
      console.error('获取播放统计失败:', error);
      throw error;
    }
  }

  async getUserPlayStat(userName: string): Promise<UserPlayStat> {
    const cached = this.readUserStatsCache(userName);
    if (cached) {
      return cached;
    }
    return (await this.getUserPlayStatWithRecords(userName)).stat;
  }

  // 用户统计 + 全量播放记录组合读取：一次 pipeline 拿齐，供 admin 统计页免双读
  async getUserPlayStatWithRecords(
    userName: string,
  ): Promise<{ stat: UserPlayStat; records: PlayRecord[] }> {
    try {
      const [hashRecords, loginStatsStored] = await this.kvPipeline<Record<
        string,
        unknown
      > | null>((pipe) => {
        pipe.hGetAll(this.prHashKey(userName));
        pipe.hGetAll(this.loginStatsKey(userName));
      });

      const playRecords = this.parseHashRecords<PlayRecord>(hashRecords);
      const records = Object.values(playRecords);
      const loginStats = normalizeLoginStats(
        (loginStatsStored ?? {}) as Partial<LoginStats>,
      );

      const stat = this.buildUserPlayStat(userName, records, loginStats);
      this.writeUserStatsCache(userName, stat);
      return { stat, records };
    } catch (error) {
      console.error(`获取用户 ${userName} 统计失败:`, error);
      throw error;
    }
  }

  private buildUserPlayStat(
    userName: string,
    playRecords: PlayRecord[],
    loginStats: LoginStats,
  ): UserPlayStat {
    // 剔除未来时间戳脏记录，避免其霸占最近播放与污染时长统计
    const records = playRecords.filter((record) => !hasFutureSaveTime(record));
    const totalWatchTime = records.reduce(
      (sum, record) => sum + (record.play_time || 0),
      0,
    );
    const totalPlays = records.length;
    const lastPlayTime = records.length
      ? Math.max(...records.map((r) => r.save_time || 0))
      : 0;

    const totalMovies = new Set(
      records.map((r) => `${r.title}_${r.source_name}_${r.year}`),
    ).size;

    const firstWatchDate = records.length
      ? Math.min(...records.map((r) => r.save_time || Date.now()))
      : Date.now();

    const recentRecords = records
      .sort((a, b) => (b.save_time || 0) - (a.save_time || 0))
      .slice(0, 10);

    const avgWatchTime = totalPlays > 0 ? totalWatchTime / totalPlays : 0;

    const sourceMap = new Map<string, number>();
    records.forEach((record) => {
      const sourceName = record.source_name || '未知来源';
      sourceMap.set(sourceName, (sourceMap.get(sourceName) || 0) + 1);
    });

    const mostWatchedSource =
      sourceMap.size > 0
        ? Array.from(sourceMap.entries()).reduce((a, b) =>
            a[1] > b[1] ? a : b,
          )[0]
        : '';

    return {
      username: userName,
      totalWatchTime,
      totalPlays,
      lastPlayTime,
      recentRecords,
      avgWatchTime,
      mostWatchedSource,
      totalMovies,
      firstWatchDate,
      lastUpdateTime: Date.now(),
      loginCount: loginStats.loginCount,
      firstLoginTime: loginStats.firstLoginTime,
      lastLoginTime: loginStats.lastLoginTime,
      lastLoginDate: loginStats.lastLoginDate,
    };
  }

  async getContentStats(limit = 10): Promise<ContentStat[]> {
    try {
      const allUsers = await this.getAllUsers();
      const contentMap = new Map<
        string,
        {
          record: PlayRecord;
          playCount: number;
          totalWatchTime: number;
          lastPlayed: number;
          users: Set<string>;
        }
      >();

      // 分批并行收集所有播放记录（串行逐用户 RTT 在隧道环境下代价高）
      const PLAY_RECORDS_BATCH_SIZE = 8;
      const recordsByUsername: Array<[string, Record<string, PlayRecord>]> = [];
      for (let i = 0; i < allUsers.length; i += PLAY_RECORDS_BATCH_SIZE) {
        const batch = allUsers.slice(i, i + PLAY_RECORDS_BATCH_SIZE);
        const batchRecords = await Promise.all(
          batch.map(
            async (username): Promise<[string, Record<string, PlayRecord>]> => [
              username,
              await this.getAllPlayRecords(username),
            ],
          ),
        );
        recordsByUsername.push(...batchRecords);
      }

      for (const [username, playRecords] of recordsByUsername) {
        for (const [key, record] of Object.entries(playRecords)) {
          let content = contentMap.get(key);
          if (!content) {
            content = {
              record,
              playCount: 0,
              totalWatchTime: 0,
              lastPlayed: 0,
              users: new Set(),
            };
            contentMap.set(key, content);
          }

          content.playCount += 1;
          content.totalWatchTime += record.play_time || 0;
          content.users.add(username);
          if ((record.save_time || 0) > content.lastPlayed) {
            content.lastPlayed = record.save_time || 0;
          }
        }
      }

      return Array.from(contentMap.entries())
        .map(([key, data]) => {
          const { source, id } = parseStorageKey(key) || { source: '', id: '' };
          return {
            source,
            id,
            title: data.record.title || '未知标题',
            source_name: data.record.source_name || '未知来源',
            cover: data.record.cover || '',
            year: data.record.year || '',
            playCount: data.playCount,
            totalWatchTime: data.totalWatchTime,
            averageWatchTime:
              data.playCount > 0 ? data.totalWatchTime / data.playCount : 0,
            lastPlayed: data.lastPlayed,
            uniqueUsers: data.users.size,
          };
        })
        .sort((a, b) => b.playCount - a.playCount)
        .slice(0, limit);
    } catch (error) {
      console.error('获取内容统计失败:', error);
      return [];
    }
  }

  async updatePlayStatistics(
    _userName: string,
    _source: string,
    _id: string,
    _watchTime: number,
  ): Promise<void> {
    try {
      await this.deleteCache('play_stats_summary');
    } catch (error) {
      console.error('更新播放统计失败:', error);
    }
  }

  async updateUserLoginStats(
    userName: string,
    loginTime: number,
    isFirstLogin?: boolean,
  ): Promise<void> {
    try {
      const loginStatsKey = this.loginStatsKey(userName);
      const currentRaw = await this.kvHGetAll(loginStatsKey);
      const currentStats = normalizeLoginStats(
        (currentRaw ?? {}) as Partial<LoginStats>,
      );
      const firstLoginTime =
        isFirstLogin || !currentStats.firstLoginTime
          ? loginTime
          : currentStats.firstLoginTime;

      // HINCRBY 与 HSET 相互独立，合并为一次 pipeline 往返
      await this.kvPipeline((pipe) => {
        pipe.hIncrBy(loginStatsKey, 'loginCount', 1).hSetObject(loginStatsKey, {
          firstLoginTime: String(firstLoginTime),
          lastLoginTime: String(loginTime),
          lastLoginDate: String(loginTime),
        });
      });
      this.invalidateUserStatsCache(userName);
    } catch (error) {
      console.error(`更新用户 ${userName} 登入统计失败:`, error);
      throw error;
    }
  }
}
