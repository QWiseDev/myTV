import { AdminConfig } from './admin.types';
import {
  clearKvCacheByPrefix,
  deleteKvCache,
  deleteKvCacheHashField,
  deleteKvCacheHashFields,
  deleteKvCacheIfValue,
  getKvCache,
  getKvCacheHash,
  getKvCacheHashField,
  type KvCacheOps,
  pruneKvListCache,
  sampleKvCacheSizes,
  scanKvKeys,
  setKvCache,
  setKvCacheHashField,
  setKvCacheIfAbsent,
  upsertKvGuestWatching,
} from './kv-storage/cache';
import {
  commitDeploymentSnapshot,
  type KvDeploymentOps,
  readDeploymentHash as readKvDeploymentHash,
  readDeploymentValue as readKvDeploymentValue,
  runDeploymentLease,
  updateDeploymentConfig,
  writeDeploymentField as writeKvDeploymentField,
} from './kv-storage/deployment';
import {
  deleteKvDirectMessageThread,
  DM_PRESENCE_KEY,
  dmThreadsKey,
  dmUnreadKey,
  dmUserMessageKeysKey,
  type KvDirectMessageOps,
  markKvDirectMessagesRead,
  removeKvDirectMessagePresence,
  sendKvDirectMessage,
  syncKvDirectMessageInbox,
} from './kv-storage/direct-messages';
import {
  getKvSlotLeaderboard,
  getKvSlotUserData,
  type KvSlotOps,
  listKvSlotUsers,
  setKvSlotUserData,
} from './kv-storage/slot';
import {
  getKvContentStats,
  getKvPlayStats,
  getKvUserPlayStat,
  getKvUserPlayStatWithRecords,
  type KvStatsOps,
  updateKvPlayStatistics,
  updateKvUserLoginStats,
  UserStatsLruCache,
} from './kv-storage/stats';
import { hashPassword, isPasswordHash, verifyPassword } from './password';
import {
  exportStorageBackup,
  publishStorageRestore,
  type StorageBackup,
  type StorageRestore,
} from './storage-backup';
import {
  ensureString,
  ensureStringArray,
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
    try {
      await this.setCacheHashField('watching:latest', userName, {
        key,
        record,
      });
    } catch (error) {
      console.warn('更新实时观看索引失败:', error);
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
    try {
      const latest = await this.getCacheHashField('watching:latest', userName);
      if (
        latest &&
        typeof latest === 'object' &&
        (latest as { key?: string }).key === key
      ) {
        await this.deleteCacheHashField('watching:latest', userName);
      }
    } catch (error) {
      console.warn('清理实时观看索引失败:', error);
    }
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
    try {
      const latest = await this.getCacheHashField('watching:latest', userName);
      if (
        latest &&
        typeof latest === 'object' &&
        uniqueKeys.includes((latest as { key?: string }).key || '')
      ) {
        await this.deleteCacheHashField('watching:latest', userName);
      }
    } catch (error) {
      console.warn('清理实时观看索引失败:', error);
    }
    this.invalidateUserStatsCache(userName);
  }

  async clearAllPlayRecords(userName: string): Promise<void> {
    await this.kvDel(this.prHashKey(userName));
    try {
      await this.deleteCacheHashField('watching:latest', userName);
    } catch (error) {
      console.warn('清理实时观看索引失败:', error);
    }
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
    // 私信消息列表由双方共享，删除用户时一并清理包含该用户的消息键，避免对端继续读取已删除账户的内容。
    const messageKeysIndex = dmUserMessageKeysKey(userName);
    const indexedMessageKeys = (await this.kvSMembers(messageKeysIndex)) || [];
    const directMessageKeys =
      indexedMessageKeys.length > 0
        ? indexedMessageKeys
        : (await this.kvScanKeys('dm:msgs:*')).filter((key) => {
            const parts = key.slice('dm:msgs:'.length).split(':');
            return (
              parts.length === 2 && parts.includes(encodeURIComponent(userName))
            );
          });

    await this.kvPipeline((pipe) => {
      pipe
        .del([
          this.userPwdKey(userName),
          this.shKey(userName),
          this.prHashKey(userName),
          this.favHashKey(userName),
          this.skipHashKey(userName),
          this.loginStatsKey(userName),
          dmThreadsKey(userName),
          dmUnreadKey(userName),
          // 老虎机数据（确保排行榜与用户集合不残留）
          slotUserKey(userName),
        ])
        .hDel(DM_PRESENCE_KEY, userName)
        .sRem(slotUsersKey(), userName)
        .sRem(this.usersSetKey(), userName);
      for (const rankType of SLOT_RANK_TYPES) {
        pipe.zRem(slotRankKey(rankType), userName);
      }
      pipe.del(messageKeysIndex);
      for (const key of episodeSkipKeys) {
        pipe.del(key);
      }
      for (const key of directMessageKeys) {
        pipe.del(key);
      }
    });
    try {
      await this.deleteCacheHashFields('watching:latest', [userName]);
      await this.deleteCacheHashFields('watching:latest-ip', [userName]);
    } catch (error) {
      console.warn('清理实时观看索引失败:', error);
    }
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
  private get deploymentOps(): KvDeploymentOps {
    return {
      kvGet: (key) => this.kvGet(key),
      kvHGetAll: (key) => this.kvHGetAll(key),
      kvHSet: (key, field, value) => this.kvHSet(key, field, value),
      kvEval: (script, args) => this.kvEval(script, args),
      parseStoredObject: (value) => this.parseStoredObject(value),
      parseHashRecords: (entries) => this.parseHashRecords(entries),
    };
  }

  async readDeploymentValue<T>(name: string): Promise<T | null> {
    return readKvDeploymentValue<T>(this.deploymentOps, name);
  }

  async readDeploymentHash<T>(name: string) {
    return readKvDeploymentHash<T>(this.deploymentOps, name);
  }

  async writeDeploymentField(name: string, field: string, data: unknown) {
    await writeKvDeploymentField(this.deploymentOps, name, field, data);
  }

  async commitSnapshot(
    key: string,
    pointer: { version: number; manifest: string; count: number },
    version: number,
  ) {
    return commitDeploymentSnapshot(this.deploymentOps, key, pointer, version);
  }

  async updateDeployment(version: number, data: unknown) {
    return updateDeploymentConfig(this.deploymentOps, version, data);
  }

  async lease(
    name: string,
    holder: string,
    seconds: number,
    action: 'claim' | 'extend' | 'release',
  ) {
    return runDeploymentLease(
      this.deploymentOps,
      name,
      holder,
      seconds,
      action,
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
  private get cacheOps(): KvCacheOps {
    return {
      clientName: this.clientName,
      strictCacheReads: this.strictCacheReads,
      cacheBackend: this.cacheBackend,
      cacheKey: (key) => this.cacheKey(key),
      kvGet: (key) => this.kvGet(key),
      kvSet: (key, value) => this.kvSet(key, value),
      kvSetEx: (key, ttlSeconds, value) => this.kvSetEx(key, ttlSeconds, value),
      kvDel: (keys) => this.kvDel(keys),
      kvHGet: (key, field) => this.kvHGet(key, field),
      kvHGetAll: (key) => this.kvHGetAll(key),
      kvHSet: (key, field, value) => this.kvHSet(key, field, value),
      kvHDel: (key, field) => this.kvHDel(key, field),
      kvPipeline: (queue) => this.kvPipeline(queue),
      kvScanKeys: (pattern) => this.kvScanKeys(pattern),
      kvEval: (script, args) => this.kvEval(script, args),
      onCacheMissInDev: (key, cacheKey) => this.onCacheMissInDev(key, cacheKey),
      onCacheSetInDev: (key, cacheKey) => this.onCacheSetInDev(key, cacheKey),
    };
  }

  async getCache(key: string): Promise<unknown> {
    return getKvCache(this.cacheOps, key);
  }

  async setCache(
    key: string,
    data: unknown,
    expireSeconds?: number,
  ): Promise<void> {
    return setKvCache(this.cacheOps, key, data, expireSeconds);
  }

  async deleteCache(key: string): Promise<void> {
    return deleteKvCache(this.cacheOps, key);
  }

  // ---------- 通用缓存 hash 聚合 ----------
  async getCacheHash(
    key: string,
    strict = false,
  ): Promise<Record<string, unknown>> {
    return getKvCacheHash(this.cacheOps, key, strict);
  }

  async getCacheHashField(key: string, field: string): Promise<unknown> {
    return getKvCacheHashField(this.cacheOps, key, field);
  }

  async setCacheHashField(
    key: string,
    field: string,
    data: unknown,
    expireSeconds?: number,
  ): Promise<void> {
    return setKvCacheHashField(this.cacheOps, key, field, data, expireSeconds);
  }

  async deleteCacheHashField(key: string, field: string): Promise<void> {
    return deleteKvCacheHashField(this.cacheOps, key, field);
  }

  async deleteCacheHashFields(key: string, fields: string[]): Promise<void> {
    return deleteKvCacheHashFields(this.cacheOps, key, fields);
  }

  async setCacheIfAbsent(
    key: string,
    data: unknown,
    expireSeconds: number,
  ): Promise<boolean> {
    return setKvCacheIfAbsent(this.cacheOps, key, data, expireSeconds);
  }

  async deleteCacheIfValue(key: string, value: string): Promise<boolean> {
    return deleteKvCacheIfValue(this.cacheOps, key, value);
  }

  async upsertGuestWatching(
    key: string,
    field: string,
    data: unknown,
    expireSeconds: number,
    now: number,
    windowMs: number,
    maxPerIp: number,
    maxTotal: number,
  ): Promise<void> {
    return upsertKvGuestWatching(
      this.cacheOps,
      key,
      field,
      data,
      expireSeconds,
      now,
      windowMs,
      maxPerIp,
      maxTotal,
    );
  }

  async sampleCacheSizes() {
    return sampleKvCacheSizes(this.cacheOps);
  }

  async pruneListCache(key: string, owners: string[], cutoff: number) {
    return pruneKvListCache(this.cacheOps, key, owners, cutoff);
  }

  async keys(pattern: string): Promise<string[]> {
    return scanKvKeys(this.cacheOps, pattern);
  }

  async clearCacheByPrefix(prefix: string): Promise<number> {
    return clearKvCacheByPrefix(this.cacheOps, prefix);
  }

  // ---------- 老虎机业务结构化能力 ----------
  private get slotOps(): KvSlotOps {
    return {
      kvHGetAll: (key) => this.kvHGetAll(key),
      kvPipeline: (queue) => this.kvPipeline(queue),
      kvSMembers: (key) => this.kvSMembers(key),
      kvZRevRangeWithScores: (key, start, stop) =>
        this.kvZRevRangeWithScores(key, start, stop),
      kvEval: (script, args) => this.kvEval(script, args),
    };
  }

  async getSlotUserData(userName: string): Promise<SlotUserData | null> {
    return getKvSlotUserData(this.slotOps, userName);
  }

  async setSlotUserData(
    userName: string,
    data: SlotUserData,
    expireSeconds = 86400 * 30,
  ): Promise<void> {
    return setKvSlotUserData(this.slotOps, userName, data, expireSeconds);
  }

  async listSlotUsers(): Promise<Array<SlotUserData & { username: string }>> {
    return listKvSlotUsers(this.slotOps);
  }

  async getSlotLeaderboard(
    type = 'coins',
    limit = 10,
  ): Promise<Array<SlotUserData & { username: string }>> {
    return getKvSlotLeaderboard(this.slotOps, type, limit);
  }

  // ---------- 限流 ----------
  // 原子检查滑动窗口并计数，拒绝请求不延长锁定。
  async rateWindow(
    key: string,
    action: 'consume' | 'peek' | 'reset',
    limit: number,
    windowMs: number,
  ) {
    const safeLimit = Math.max(1, Math.floor(limit));
    const safeWindowMs = Math.max(1, Math.floor(windowMs));
    const result = await this.kvEval(
      `local key, action = ARGV[1], ARGV[2]
       local limit, window, now = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
       if action == 'reset' then redis.call('DEL', key) return 0 end
       redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
       if redis.call('ZCARD', key) >= limit then
         local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
         local oldestScore = oldest and oldest[2] and tonumber(oldest[2]) or now
         return math.max(1, oldestScore + window - now)
       end
       if action == 'consume' then
         redis.call('ZADD', key, now, ARGV[6])
         redis.call('PEXPIRE', key, window)
       end
       return 0`,
      [
        'rate:window:' + key,
        action,
        String(safeLimit),
        String(safeWindowMs),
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
  private readonly userStatsCache = new UserStatsLruCache();

  private get statsOps(): KvStatsOps {
    return {
      userStatsCache: this.userStatsCache,
      prHashKey: (user) => this.prHashKey(user),
      loginStatsKey: (user) => this.loginStatsKey(user),
      getCache: (key) => this.getCache(key),
      setCache: (key, data, ttl) => this.setCache(key, data, ttl),
      deleteCache: (key) => this.deleteCache(key),
      getAllUsers: () => this.getAllUsers(),
      getAllPlayRecords: (userName) => this.getAllPlayRecords(userName),
      kvHGetAll: (key) => this.kvHGetAll(key),
      kvPipeline: (queue) => this.kvPipeline(queue),
      parseHashRecords: (entries) => this.parseHashRecords(entries),
    };
  }

  protected invalidateUserStatsCache(userName: string): void {
    this.userStatsCache.delete(userName);
  }

  protected clearUserStatsCache(): void {
    this.userStatsCache.clear();
  }

  async getPlayStats(): Promise<PlayStatsResult> {
    return getKvPlayStats(this.statsOps);
  }

  async getUserPlayStat(userName: string): Promise<UserPlayStat> {
    return getKvUserPlayStat(this.statsOps, userName);
  }

  // 用户统计 + 全量播放记录组合读取：一次 pipeline 拿齐，供 admin 统计页免双读
  async getUserPlayStatWithRecords(
    userName: string,
  ): Promise<{ stat: UserPlayStat; records: PlayRecord[] }> {
    return getKvUserPlayStatWithRecords(this.statsOps, userName);
  }

  async getContentStats(limit = 10): Promise<ContentStat[]> {
    return getKvContentStats(this.statsOps, limit);
  }

  async updatePlayStatistics(
    _userName: string,
    _source: string,
    _id: string,
    _watchTime: number,
  ): Promise<void> {
    return updateKvPlayStatistics(this.statsOps);
  }

  async updateUserLoginStats(
    userName: string,
    loginTime: number,
    isFirstLogin?: boolean,
  ): Promise<void> {
    return updateKvUserLoginStats(
      this.statsOps,
      userName,
      loginTime,
      isFirstLogin,
    );
  }

  // ---------- 站内私信与在线状态 ----------
  private get directMessageOps(): KvDirectMessageOps {
    return {
      kvDel: (keys) => this.kvDel(keys),
      kvHDel: (key, field) => this.kvHDel(key, field),
      kvHGetAll: (key) => this.kvHGetAll(key),
      kvSMembers: (key) => this.kvSMembers(key),
      kvLRange: (key, start, stop) => this.kvLRange(key, start, stop),
      kvPipeline: (queue) => this.kvPipeline(queue),
      kvTransaction: (queue) => this.kvTransaction(queue),
      parseStoredObject: (value) => this.parseStoredObject(value),
    };
  }

  async syncDirectMessageInbox(
    params: Parameters<typeof syncKvDirectMessageInbox>[1],
  ) {
    return syncKvDirectMessageInbox(this.directMessageOps, params);
  }

  async sendDirectMessage(params: Parameters<typeof sendKvDirectMessage>[1]) {
    return sendKvDirectMessage(this.directMessageOps, params);
  }

  async markDirectMessagesRead(username: string, peer?: string): Promise<void> {
    return markKvDirectMessagesRead(this.directMessageOps, username, peer);
  }

  async deleteDirectMessageThread(
    username: string,
    peer: string,
  ): Promise<void> {
    return deleteKvDirectMessageThread(this.directMessageOps, username, peer);
  }

  async removeDirectMessagePresence(username: string): Promise<void> {
    return removeKvDirectMessagePresence(this.directMessageOps, username);
  }
}
