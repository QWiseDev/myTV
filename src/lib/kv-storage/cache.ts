import type { KvPipeline } from '../kv-storage-base.db';
import { decodeHashObject, decodeHashValue } from '../storage-shared';
import type { IStorage } from '../types';

export interface KvCacheOps {
  clientName: string;
  strictCacheReads: boolean;
  cacheBackend: IStorage | null;
  cacheKey: (key: string) => string;
  kvGet: (key: string) => Promise<unknown>;
  kvSet: (key: string, value: string) => Promise<void>;
  kvSetEx: (key: string, ttlSeconds: number, value: string) => Promise<void>;
  kvDel: (keys: string | string[]) => Promise<number>;
  kvHGet: (key: string, field: string) => Promise<unknown>;
  kvHGetAll: (key: string) => Promise<Record<string, unknown> | null>;
  kvHSet: (key: string, field: string, value: string) => Promise<void>;
  kvHDel: (key: string, field: string) => Promise<void>;
  kvPipeline: <T = unknown>(queue: (pipe: KvPipeline) => void) => Promise<T[]>;
  kvScanKeys: (pattern: string) => Promise<string[]>;
  kvEval: (script: string, args: string[]) => Promise<unknown>;
  onCacheMissInDev: (key: string, cacheKey: string) => Promise<void>;
  onCacheSetInDev: (key: string, cacheKey: string) => Promise<void>;
}

const SAMPLE_CACHE_SIZES_SCRIPT = `
local page = redis.call('SCAN', ARGV[1], 'MATCH', 'cache:*', 'COUNT', 100)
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
return {page[1], entries}`;

const PRUNE_LIST_CACHE_SCRIPT = `
local active = {}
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
return page[1]`;

export async function getKvCache(
  ops: KvCacheOps,
  key: string,
): Promise<unknown> {
  if (ops.cacheBackend) return ops.cacheBackend.getCache(key);
  try {
    const cacheKey = ops.cacheKey(key);
    const val = await ops.kvGet(cacheKey);

    if (val === null || val === undefined || val === '') {
      if (process.env.NODE_ENV === 'development') {
        await ops.onCacheMissInDev(key, cacheKey);
      }
      return null;
    }

    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) {
        console.error(
          `${ops.clientName} returned HTML instead of JSON. Connection issue detected.`,
        );
        return null;
      }

      try {
        return JSON.parse(val) as unknown;
      } catch (parseError) {
        console.warn(
          `${ops.clientName} JSON解析失败，返回原字符串 (key: ${key}):`,
          parseError,
        );
        return val;
      }
    }

    return val;
  } catch (error) {
    if (ops.strictCacheReads) throw error;
    console.error(`${ops.clientName} getCache error (key: ${key}):`, error);
    return null;
  }
}

export async function setKvCache(
  ops: KvCacheOps,
  key: string,
  data: unknown,
  expireSeconds?: number,
): Promise<void> {
  if (ops.cacheBackend) {
    return ops.cacheBackend.setCache(key, data, expireSeconds);
  }
  try {
    const cacheKey = ops.cacheKey(key);
    const value = JSON.stringify(data);

    if (expireSeconds !== undefined) {
      if (expireSeconds <= 0) {
        const error = new Error(
          `${ops.clientName} Invalid TTL: ${expireSeconds} seconds. TTL must be positive.`,
        );
        console.error(error.message);
        throw error;
      }

      // Kvrocks 兼容性：确保 TTL 为正整数
      const ttl = Math.max(1, Math.ceil(expireSeconds));
      if (ttl !== expireSeconds) {
        console.warn(
          `${ops.clientName} TTL rounded from ${expireSeconds} to ${ttl} seconds`,
        );
      }

      await ops.kvSetEx(cacheKey, ttl, value);

      if (process.env.NODE_ENV === 'development') {
        await ops.onCacheSetInDev(key, cacheKey);
      }
    } else {
      await ops.kvSet(cacheKey, value);
    }
  } catch (error) {
    console.error(`${ops.clientName} setCache error (key: ${key}):`, error);
    throw error;
  }
}

export async function deleteKvCache(
  ops: KvCacheOps,
  key: string,
): Promise<void> {
  if (ops.cacheBackend) return ops.cacheBackend.deleteCache(key);
  await ops.kvDel(ops.cacheKey(key));
}

export async function getKvCacheHash(
  ops: KvCacheOps,
  key: string,
  strict = false,
): Promise<Record<string, unknown>> {
  if (ops.cacheBackend) {
    return ops.cacheBackend.getCacheHash?.(key, strict) ?? {};
  }
  try {
    const all = await ops.kvHGetAll(ops.cacheKey(key));
    if (!all || Object.keys(all).length === 0) return {};
    return decodeHashObject(all);
  } catch (error) {
    if (ops.strictCacheReads) throw error;
    console.error(`${ops.clientName} getCacheHash error (key: ${key}):`, error);
    if (strict) throw error;
    return {};
  }
}

export async function getKvCacheHashField(
  ops: KvCacheOps,
  key: string,
  field: string,
): Promise<unknown> {
  if (ops.cacheBackend) {
    return (await ops.cacheBackend.getCacheHashField?.(key, field)) ?? null;
  }
  try {
    const val = await ops.kvHGet(ops.cacheKey(key), field);
    if (val === null || val === undefined) return null;
    return decodeHashValue(val);
  } catch (error) {
    if (ops.strictCacheReads) throw error;
    console.error(
      `${ops.clientName} getCacheHashField error (key: ${key}, field: ${field}):`,
      error,
    );
    return null;
  }
}

export async function setKvCacheHashField(
  ops: KvCacheOps,
  key: string,
  field: string,
  data: unknown,
  expireSeconds?: number,
): Promise<void> {
  if (ops.cacheBackend) {
    await ops.cacheBackend.setCacheHashField?.(key, field, data, expireSeconds);
    return;
  }
  try {
    const cacheKey = ops.cacheKey(key);
    const value = JSON.stringify(data);
    if (!expireSeconds || expireSeconds <= 0) {
      await ops.kvHSet(cacheKey, field, value);
      return;
    }
    const ttl = Math.max(1, Math.ceil(expireSeconds));
    await ops.kvPipeline((pipe) => {
      pipe.hSet(cacheKey, field, value).expire(cacheKey, ttl);
    });
  } catch (error) {
    console.error(
      `${ops.clientName} setCacheHashField error (key: ${key}, field: ${field}):`,
      error,
    );
    throw error;
  }
}

export async function deleteKvCacheHashField(
  ops: KvCacheOps,
  key: string,
  field: string,
): Promise<void> {
  if (ops.cacheBackend) {
    await ops.cacheBackend.deleteCacheHashField?.(key, field);
    return;
  }
  await ops.kvHDel(ops.cacheKey(key), field);
}

// 每页只返回键名和数据长度，避免后台统计下载整份列表与直播节目单。
export async function sampleKvCacheSizes(
  ops: KvCacheOps,
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  let cursor = '0';
  // SCAN 的 COUNT 仅是提示，同时限制扫描页数与样本量。
  for (let page = 0; page < 10 && result.size < 500; page++) {
    const [next, entries] = (await ops.kvEval(SAMPLE_CACHE_SIZES_SCRIPT, [
      cursor,
      String(500 - result.size),
    ])) as [string, [string, number][]];
    for (const [key, bytes] of entries) result.set(key, Number(bytes));
    cursor = String(next);
    if (cursor === '0') break;
  }
  return result;
}

// 在同一页扫描中检查并删除过期项，避免客户端拉回整张 Hash 后误删刚刚刷新的条目。
export async function pruneKvListCache(
  ops: KvCacheOps,
  key: string,
  owners: string[],
  cutoff: number,
): Promise<void> {
  let cursor = '0';
  const allowed = JSON.stringify(owners);
  do {
    cursor = String(
      await ops.kvEval(PRUNE_LIST_CACHE_SCRIPT, [
        ops.cacheKey(key),
        cursor,
        allowed,
        String(cutoff),
      ]),
    );
  } while (cursor !== '0');
}

export async function scanKvKeys(
  ops: KvCacheOps,
  pattern: string,
): Promise<string[]> {
  if (pattern.startsWith('cache:') && ops.cacheBackend) {
    return ops.cacheBackend.keys(pattern);
  }
  try {
    return await ops.kvScanKeys(pattern);
  } catch (error) {
    console.error(`${ops.clientName} keys error (pattern: ${pattern}):`, error);
    return [];
  }
}

export async function clearKvCacheByPrefix(
  ops: KvCacheOps,
  prefix: string,
): Promise<number> {
  if (!prefix) return 0;
  if (ops.cacheBackend) return ops.cacheBackend.clearCacheByPrefix(prefix);
  const keys = await ops.kvScanKeys(`cache:${prefix}*`);
  const batchSize = 500;
  let removed = 0;
  for (let offset = 0; offset < keys.length; offset += batchSize) {
    const batch = keys.slice(offset, offset + batchSize);
    removed += await ops.kvDel(batch);
  }
  return removed;
}
