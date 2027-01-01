/* eslint-disable @typescript-eslint/no-explicit-any */

import { AdminConfig } from './admin.types';
import { withPool } from './cache-pool.server';
import { managed, policy } from './deployment.server';
import { KvStorageBase } from './kv-storage-base.db';
import { KvrocksStorage } from './kvrocks.db';
import { paginatePlayRecords } from './play-records-pagination';
import { RedisStorage } from './redis.db';
import type { StorageBackup, StorageRestore } from './storage-backup';
import { generateStorageKey } from './storage-key';
import {
  ContentStat,
  EpisodeSkipConfig,
  Favorite,
  IStorage,
  PlayRecord,
  PlayRecordsPage,
  PlayRecordsPageOptions,
  PlayStatsResult,
  UserPlayStat,
} from './types';
import { UpstashRedisStorage } from './upstash.db';

export { generateStorageKey, parseStorageKey } from './storage-key';

type StorageType = 'redis' | 'upstash' | 'kvrocks';

function resolveStorageType(
  raw: string | undefined,
  fallback: StorageType = 'redis',
): StorageType {
  const type = raw?.trim();
  if (!type) return fallback;
  if (type === 'redis' || type === 'upstash' || type === 'kvrocks') {
    return type;
  }
  throw new Error(`不支持的存储类型: ${type}`);
}

function resolveCoreStorageType(): StorageType {
  return resolveStorageType(
    process.env.CORE_STORAGE_TYPE || process.env.NEXT_PUBLIC_STORAGE_TYPE,
  );
}

function resolveCacheStorageType(): StorageType | null {
  const raw = process.env.CACHE_STORAGE_TYPE?.trim();
  if (!raw || raw === 'same' || raw === 'core' || raw === 'shared') {
    return null;
  }
  return resolveStorageType(raw);
}

function createStorageByType(
  type: StorageType,
  role: 'core' | 'cache',
): KvStorageBase {
  const isCache = role === 'cache';
  switch (type) {
    case 'redis':
      return new RedisStorage({
        url: isCache
          ? process.env.CACHE_REDIS_URL?.trim() || process.env.REDIS_URL
          : process.env.CORE_REDIS_URL?.trim() || process.env.REDIS_URL,
        clientName: isCache ? 'Redis Cache' : 'Redis',
        globalSymbol: Symbol.for(
          isCache ? '__KLMTV_CACHE_REDIS_CLIENT__' : '__KLMTV_REDIS_CLIENT__',
        ),
      });
    case 'upstash':
      return new UpstashRedisStorage({
        url: isCache
          ? process.env.CACHE_UPSTASH_URL?.trim() || process.env.UPSTASH_URL
          : process.env.CORE_UPSTASH_URL?.trim() || process.env.UPSTASH_URL,
        token: isCache
          ? process.env.CACHE_UPSTASH_TOKEN?.trim() || process.env.UPSTASH_TOKEN
          : process.env.CORE_UPSTASH_TOKEN?.trim() || process.env.UPSTASH_TOKEN,
        clientName: isCache ? 'Upstash Cache' : 'Upstash',
        globalKey: Symbol.for(
          isCache
            ? '__KLMTV_CACHE_UPSTASH_REDIS_CLIENT__'
            : '__KLMTV_UPSTASH_REDIS_CLIENT__',
        ),
      });
    case 'kvrocks':
      return new KvrocksStorage({
        url: isCache
          ? process.env.CACHE_KVROCKS_URL?.trim() || process.env.KVROCKS_URL
          : process.env.CORE_KVROCKS_URL?.trim() || process.env.KVROCKS_URL,
        clientName: isCache ? 'Kvrocks Cache' : 'Kvrocks',
        globalSymbol: Symbol.for(
          isCache
            ? '__KLMTV_CACHE_KVROCKS_CLIENT__'
            : '__KLMTV_KVROCKS_CLIENT__',
        ),
      });
  }
}

export class DbManager {
  private core: KvStorageBase | null = null;
  private cache: KvStorageBase | null = null;

  // 核心请求不解析缓存库配置，内部统计等首次需要缓存时再建立连接。
  coreStorage(): KvStorageBase {
    if (!this.core) {
      this.core = createStorageByType(resolveCoreStorageType(), 'core');
      if (!managed()) this.core.setCacheStorage(() => this.cacheStorage());
    }
    return this.core;
  }

  private cacheStorage(): KvStorageBase {
    if (!this.cache) {
      const type = resolveCacheStorageType();
      this.cache = type
        ? createStorageByType(type, 'cache')
        : this.coreStorage();
    }
    return this.cache;
  }

  private async getStorage(): Promise<IStorage> {
    return this.coreStorage();
  }

  private localRedis?: KvStorageBase;
  private async useCache<T>(
    operation: (storage: KvStorageBase) => Promise<T>,
  ): Promise<T> {
    if (managed()) {
      const { cache } = await policy();
      if (
        cache === 'pool' ||
        (cache === 'env' && process.env.CACHE_STORAGE_TYPE === 'upstash-pool')
      ) {
        return withPool(({ storage }) => operation(storage));
      }
      if (cache === 'redis') {
        if (!process.env.CACHE_REDIS_URL)
          throw new Error('缺少 CACHE_REDIS_URL');
        this.localRedis ??= createStorageByType('redis', 'cache');
        return operation(this.localRedis);
      }
    }
    return operation(this.cacheStorage());
  }

  async compareAndSetAdminConfig(expected: string | null, config: AdminConfig) {
    return this.coreStorage().compareAndSetAdminConfig(expected, config);
  }

  async getPlayRecord(
    userName: string,
    source: string,
    id: string,
  ): Promise<PlayRecord | null> {
    const storage = await this.getStorage();
    const key = generateStorageKey(source, id);
    return storage.getPlayRecord(userName, key);
  }

  async savePlayRecord(
    userName: string,
    source: string,
    id: string,
    record: PlayRecord,
    replacedKeys?: string[],
  ): Promise<void> {
    const storage = await this.getStorage();
    const key = generateStorageKey(source, id);
    await storage.setPlayRecord(userName, key, record, replacedKeys);
  }

  async getAllPlayRecords(userName: string): Promise<{
    [key: string]: PlayRecord;
  }> {
    const storage = await this.getStorage();
    return storage.getAllPlayRecords(userName);
  }

  async getPlayRecordsPage(
    userName: string,
    options: PlayRecordsPageOptions = {},
  ): Promise<PlayRecordsPage> {
    const storage = await this.getStorage();
    if (typeof storage.getPlayRecordsPage === 'function') {
      return storage.getPlayRecordsPage(userName, options);
    }

    const records = await storage.getAllPlayRecords(userName);
    return paginatePlayRecords(records, options);
  }

  async clearAllPlayRecords(userName: string): Promise<void> {
    const storage = await this.getStorage();
    await storage.clearAllPlayRecords(userName);
  }

  async clearAllFavorites(userName: string): Promise<void> {
    const storage = await this.getStorage();
    await storage.clearAllFavorites(userName);
  }

  async deletePlayRecord(
    userName: string,
    source: string,
    id: string,
  ): Promise<void> {
    const storage = await this.getStorage();
    const key = generateStorageKey(source, id);
    await storage.deletePlayRecord(userName, key);
  }

  async deletePlayRecords(userName: string, keys: string[]): Promise<void> {
    const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
    if (uniqueKeys.length === 0) return;

    const storage = await this.getStorage();
    if (typeof storage.deletePlayRecords === 'function') {
      await storage.deletePlayRecords(userName, uniqueKeys);
      return;
    }

    await Promise.all(
      uniqueKeys.map((key) => storage.deletePlayRecord(userName, key)),
    );
  }

  async getFavorite(
    userName: string,
    source: string,
    id: string,
  ): Promise<Favorite | null> {
    const storage = await this.getStorage();
    const key = generateStorageKey(source, id);
    return storage.getFavorite(userName, key);
  }

  async saveFavorite(
    userName: string,
    source: string,
    id: string,
    favorite: Favorite,
  ): Promise<void> {
    const storage = await this.getStorage();
    const key = generateStorageKey(source, id);
    await storage.setFavorite(userName, key, favorite);
  }

  async getAllFavorites(
    userName: string,
  ): Promise<{ [key: string]: Favorite }> {
    const storage = await this.getStorage();
    return storage.getAllFavorites(userName);
  }

  async deleteFavorite(
    userName: string,
    source: string,
    id: string,
  ): Promise<void> {
    const storage = await this.getStorage();
    const key = generateStorageKey(source, id);
    await storage.deleteFavorite(userName, key);
  }

  async isFavorited(
    userName: string,
    source: string,
    id: string,
  ): Promise<boolean> {
    const favorite = await this.getFavorite(userName, source, id);
    return favorite !== null;
  }

  async registerUser(userName: string, password: string): Promise<void> {
    const storage = await this.getStorage();
    await storage.registerUser(userName, password);
  }

  async verifyUser(userName: string, password: string): Promise<boolean> {
    const storage = await this.getStorage();
    return storage.verifyUser(userName, password);
  }

  async checkUserExist(userName: string): Promise<boolean> {
    const storage = await this.getStorage();
    return storage.checkUserExist(userName);
  }

  async changePassword(userName: string, newPassword: string): Promise<void> {
    const storage = await this.getStorage();
    await storage.changePassword(userName, newPassword);
  }

  async deleteUser(userName: string): Promise<void> {
    const storage = await this.getStorage();
    await storage.deleteUser(userName);
  }

  async getSearchHistory(userName: string): Promise<string[]> {
    const storage = await this.getStorage();
    return storage.getSearchHistory(userName);
  }

  async addSearchHistory(userName: string, keyword: string): Promise<void> {
    const storage = await this.getStorage();
    await storage.addSearchHistory(userName, keyword);
  }

  async deleteSearchHistory(userName: string, keyword?: string): Promise<void> {
    const storage = await this.getStorage();
    await storage.deleteSearchHistory(userName, keyword);
  }

  async getAllUsers(): Promise<string[]> {
    const storage = await this.getStorage();
    return storage.getAllUsers();
  }

  async getAdminConfig(): Promise<AdminConfig | null> {
    const storage = await this.getStorage();
    return storage.getAdminConfig();
  }

  async saveAdminConfig(config: AdminConfig): Promise<void> {
    const storage = await this.getStorage();
    await storage.setAdminConfig(config);
  }

  async getSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<EpisodeSkipConfig | null> {
    const storage = await this.getStorage();
    return storage.getSkipConfig(userName, source, id);
  }

  async setSkipConfig(
    userName: string,
    source: string,
    id: string,
    config: EpisodeSkipConfig,
  ): Promise<void> {
    const storage = await this.getStorage();
    await storage.setSkipConfig(userName, source, id, config);
  }

  async deleteSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<void> {
    const storage = await this.getStorage();
    await storage.deleteSkipConfig(userName, source, id);
  }

  async getAllSkipConfigs(
    userName: string,
  ): Promise<{ [key: string]: EpisodeSkipConfig }> {
    const storage = await this.getStorage();
    return storage.getAllSkipConfigs(userName);
  }

  async getEpisodeSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<EpisodeSkipConfig | null> {
    const storage = await this.getStorage();
    return storage.getEpisodeSkipConfig(userName, source, id);
  }

  async saveEpisodeSkipConfig(
    userName: string,
    source: string,
    id: string,
    config: EpisodeSkipConfig,
  ): Promise<void> {
    const storage = await this.getStorage();
    await storage.saveEpisodeSkipConfig(userName, source, id, config);
  }

  async deleteEpisodeSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<void> {
    const storage = await this.getStorage();
    await storage.deleteEpisodeSkipConfig(userName, source, id);
  }

  async getAllEpisodeSkipConfigs(
    userName: string,
  ): Promise<{ [key: string]: EpisodeSkipConfig }> {
    const storage = await this.getStorage();
    return storage.getAllEpisodeSkipConfigs(userName);
  }

  async exportBackup(): Promise<StorageBackup> {
    return (await this.getStorage()).exportBackup();
  }

  async restoreBackup(restore: StorageRestore): Promise<void> {
    return (await this.getStorage()).restoreBackup(restore);
  }

  async getCache(key: string): Promise<any | null> {
    try {
      return await this.useCache((storage) => storage.getCache(key));
    } catch (error) {
      console.warn('读取缓存失败', error);
      return null;
    }
  }

  async setCache(
    key: string,
    data: any,
    expireSeconds?: number,
  ): Promise<void> {
    return this.useCache((storage) =>
      storage.setCache(key, data, expireSeconds),
    );
  }

  async setCacheIfAbsent(
    key: string,
    data: any,
    expireSeconds: number,
  ): Promise<boolean> {
    return this.useCache((storage) =>
      storage.setCacheIfAbsent(key, data, expireSeconds),
    );
  }

  async deleteCacheIfValue(key: string, value: string): Promise<boolean> {
    return this.useCache((storage) => storage.deleteCacheIfValue(key, value));
  }

  async sampleCacheSizes() {
    return this.useCache((storage) => storage.sampleCacheSizes());
  }

  async pruneListCache(key: string, owners: string[], cutoff: number) {
    return this.useCache((storage) =>
      storage.pruneListCache(key, owners, cutoff),
    );
  }

  async keys(pattern: string): Promise<string[]> {
    return pattern.startsWith('cache:')
      ? this.useCache((storage) => storage.keys(pattern))
      : this.coreStorage().keys(pattern);
  }

  async deleteCache(key: string): Promise<void> {
    return this.useCache((storage) => storage.deleteCache(key));
  }

  async clearCacheByPrefix(prefix: string): Promise<number> {
    return this.useCache((storage) => storage.clearCacheByPrefix(prefix));
  }

  // ---------- 通用缓存 hash 聚合（存储后端不支持时安全降级为空操作） ----------
  async getCacheHash(
    key: string,
    strict = false,
  ): Promise<Record<string, any>> {
    try {
      return await this.useCache((storage) =>
        storage.getCacheHash(key, strict),
      );
    } catch (error) {
      if (strict) throw error;
      return {};
    }
  }

  async getCacheHashField(key: string, field: string): Promise<any | null> {
    return this.useCache((storage) => storage.getCacheHashField(key, field));
  }

  async setCacheHashField(
    key: string,
    field: string,
    data: any,
    expireSeconds?: number,
  ): Promise<void> {
    return this.useCache((storage) =>
      storage.setCacheHashField(key, field, data, expireSeconds),
    );
  }

  async deleteCacheHashField(key: string, field: string): Promise<void> {
    return this.useCache((storage) => storage.deleteCacheHashField(key, field));
  }

  async deleteCacheHashFields(key: string, fields: string[]): Promise<void> {
    return this.useCache((storage) =>
      storage.deleteCacheHashFields(key, fields),
    );
  }

  async upsertGuestWatching(
    key: string,
    field: string,
    data: any,
    expireSeconds: number,
    now: number,
    windowMs: number,
    maxPerIp: number,
    maxTotal: number,
  ): Promise<void> {
    return this.useCache((storage) =>
      storage.upsertGuestWatching(
        key,
        field,
        data,
        expireSeconds,
        now,
        windowMs,
        maxPerIp,
        maxTotal,
      ),
    );
  }

  async getSlotUserData(userName: string): Promise<any | null> {
    const storage = await this.getStorage();
    return storage.getSlotUserData(userName);
  }

  async setSlotUserData(
    userName: string,
    data: any,
    expireSeconds = 86400 * 30,
  ): Promise<void> {
    const storage = await this.getStorage();
    await storage.setSlotUserData(userName, data, expireSeconds);
  }

  async listSlotUsers(): Promise<Array<any & { username: string }>> {
    const storage = await this.getStorage();
    return storage.listSlotUsers();
  }

  async getSlotLeaderboard(type = 'coins', limit = 10): Promise<any[]> {
    const storage = await this.getStorage();
    return storage.getSlotLeaderboard(type, limit);
  }

  async rateWindow(...args: Parameters<KvStorageBase['rateWindow']>) {
    return this.coreStorage().rateWindow(...args);
  }

  async incrementRateLimit(
    key: string,
    expireSeconds: number,
  ): Promise<number | null> {
    if (managed())
      return this.coreStorage().incrementRateLimit(key, expireSeconds);
    return this.useCache((storage) =>
      storage.incrementRateLimit(key, expireSeconds),
    );
  }

  async getPlayStats(): Promise<PlayStatsResult> {
    const storage = await this.getStorage();
    return storage.getPlayStats();
  }

  async getUserPlayStat(userName: string): Promise<UserPlayStat> {
    const storage = await this.getStorage();
    return storage.getUserPlayStat(userName);
  }

  async getUserPlayStatWithRecords(
    userName: string,
  ): Promise<{ stat: UserPlayStat; records: PlayRecord[] }> {
    const storage = await this.getStorage();
    return storage.getUserPlayStatWithRecords(userName);
  }

  async getContentStats(limit = 10): Promise<ContentStat[]> {
    const storage = await this.getStorage();
    return storage.getContentStats(limit);
  }

  async updatePlayStatistics(
    userName: string,
    source: string,
    id: string,
    watchTime: number,
  ): Promise<void> {
    const storage = await this.getStorage();
    await storage.updatePlayStatistics(userName, source, id, watchTime);
  }

  async updateUserLoginStats(
    userName: string,
    loginTime: number,
    isFirstLogin?: boolean,
  ): Promise<void> {
    const storage = await this.getStorage();
    await storage.updateUserLoginStats(userName, loginTime, isFirstLogin);
  }

  // ---------- 站内私信与在线状态（强制走核心存储，避免快照缓存池切换丢数据） ----------
  async syncDirectMessageInbox(
    params: Parameters<KvStorageBase['syncDirectMessageInbox']>[0],
  ) {
    return this.coreStorage().syncDirectMessageInbox(params);
  }

  async sendDirectMessage(
    params: Parameters<KvStorageBase['sendDirectMessage']>[0],
  ) {
    return this.coreStorage().sendDirectMessage(params);
  }

  async markDirectMessagesRead(username: string, peer?: string): Promise<void> {
    return this.coreStorage().markDirectMessagesRead(username, peer);
  }

  async deleteDirectMessageThread(
    username: string,
    peer: string,
  ): Promise<void> {
    return this.coreStorage().deleteDirectMessageThread(username, peer);
  }

  async removeDirectMessagePresence(username: string): Promise<void> {
    return this.coreStorage().removeDirectMessagePresence(username);
  }
}

export const db = new DbManager();
