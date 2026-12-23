import { Redis } from '@upstash/redis';

import { db } from './db';
import type { Instance, SnapshotPointer } from './deployment';
import {
  canCompute,
  decryptToken,
  deployment,
  digest,
  managed,
  saveDeployment,
  type StoredDeployment,
} from './deployment.server';
import { UpstashRedisStorage } from './upstash.db';

const MAX_POOL_CLIENTS = 16;
const MAX_POOL_COOLDOWN_ENTRIES = 64;
const clients = new Map<
  string,
  { identity: string; redis: Redis; storage: UpstashRedisStorage }
>();
export function poolClient(config: StoredDeployment, instance: Instance) {
  const identity = digest(instance.url + config.secrets[instance.id]);
  const cached = clients.get(instance.id);
  if (cached?.identity === identity) return cached;
  if (!clients.has(instance.id) && clients.size >= MAX_POOL_CLIENTS) {
    const oldestKey = clients.keys().next().value;
    if (oldestKey !== undefined) clients.delete(oldestKey);
  }
  const redis = new Redis({
    url: instance.url,
    token: decryptToken(config, instance.id),
    retry: false,
    signal: () => AbortSignal.timeout(3000),
  });
  const client = {
    identity,
    redis,
    storage: new UpstashRedisStorage({
      client: redis,
      clientName: 'Upstash Pool',
    }),
  };
  clients.set(instance.id, client);
  return client;
}
export function poolError(error: unknown) {
  const message = String(error);
  if (/unauthorized|forbidden|invalid token|401|403|WRONGPASS/i.test(message))
    return '凭证失效';
  if (
    /quota|exceeded.*limit|limit.*exceeded|monthly|daily limit/i.test(message)
  )
    return '额度耗尽';
  if (/429|rate limit/i.test(message)) return '请求限流';
  if (/snapshot/i.test(message)) return '快照不完整';
  return '连接失败或超时';
}
export function poolKey(instance: Instance) {
  return instance.id + ':' + digest(instance.url);
}
const POINTERS_CACHE_TTL_MS = 15_000;
let cachedPointers: {
  data: Record<string, SnapshotPointer>;
  expiresAt: number;
} | null = null;
let switchingPromise: Promise<StoredDeployment> | null = null;

function invalidateSnapshotPointersCache() {
  cachedPointers = null;
}

export async function snapshotPointers(force = false) {
  const now = Date.now();
  if (!force && cachedPointers && cachedPointers.expiresAt > now) {
    return cachedPointers.data;
  }
  const data = await db
    .coreStorage()
    .readDeploymentHash<SnapshotPointer>('snapshots');
  cachedPointers = { data, expiresAt: now + POINTERS_CACHE_TTL_MS };
  return data;
}
const prefix = 'snapshot:v1:';
type Entries = Record<string, string>;
const manifests = new Map<string, Entries>();
function encode(data: unknown) {
  return 'json:' + JSON.stringify(data);
}
async function fetchVerified(redis: Redis, hash: string) {
  const raw = await redis.get<string>(prefix + hash);
  if (typeof raw !== 'string' || digest(raw) !== hash)
    throw new Error('snapshot checksum');
  return JSON.parse(raw.slice(5));
}
async function readManifest(
  redis: Redis,
  pointer: SnapshotPointer,
  force = false,
): Promise<Entries> {
  const cached = manifests.get(pointer.manifest);
  if (!force && cached) return cached;
  const manifest = await fetchVerified(redis, pointer.manifest);
  if (
    !pointer.count ||
    manifest.version !== pointer.version ||
    Object.keys(manifest.entries).length !== pointer.count
  )
    throw new Error('snapshot manifest');
  if (manifests.size > 8) manifests.clear();
  manifests.set(pointer.manifest, manifest.entries);
  return manifest.entries;
}
export async function verifySnapshot(
  config: StoredDeployment,
  instance: Instance,
  pointer?: SnapshotPointer,
) {
  if (!pointer) throw new Error('snapshot missing');
  const { redis } = poolClient(config, instance);
  const entries = await readManifest(redis, pointer, true);
  const hashes = Array.from(new Set(Object.values(entries)));
  for (let i = 0; i < hashes.length; i += 16) {
    const batch = hashes.slice(i, i + 16);
    const values = await redis.mget<(string | null)[]>(
      ...batch.map((hash) => prefix + hash),
    );
    if (batch.some((hash, j) => !values[j] || digest(values[j]!) !== hash))
      throw new Error('snapshot content');
  }
}
const cooldown = new Map<string, number>();
export function resetPoolCooldown(instance: Instance) {
  cooldown.delete(poolKey(instance));
}
async function switchPool(config: StoredDeployment, failed: Instance) {
  if (switchingPromise) return switchingPromise;
  const task = (async () => {
    const pointers = await snapshotPointers(true);
    const candidates = config.pool
      .filter(
        (p) =>
          p.enabled &&
          p.id !== failed.id &&
          (cooldown.get(poolKey(p)) ?? 0) <= Date.now() &&
          pointers[poolKey(p)],
      )
      .sort(
        (a, b) =>
          pointers[poolKey(b)].version - pointers[poolKey(a)].version ||
          a.priority - b.priority,
      );
    for (const candidate of candidates) {
      try {
        await verifySnapshot(config, candidate, pointers[poolKey(candidate)]);
      } catch (error) {
        await db
          .coreStorage()
          .writeDeploymentField('errors', candidate.id, poolError(error));
        continue;
      }
      const standby =
        candidate.id === config.standby ? failed.id : config.standby;
      await saveDeployment({ ...config, active: candidate.id, standby });
      invalidateSnapshotPointersCache();
      return deployment(true);
    }
    throw new Error('没有可用的完整快照');
  })();
  switchingPromise = task;
  try {
    return await task;
  } finally {
    if (switchingPromise === task) switchingPromise = null;
  }
}
export async function withPool<T>(
  operation: (
    client: ReturnType<typeof poolClient>,
    instance: Instance,
  ) => Promise<T>,
): Promise<T> {
  const config = await deployment();
  const active = config.pool.find((p) => p.enabled && p.id === config.active);
  if (!active) throw new Error('未配置活动缓存库');
  const key = poolKey(active);
  if ((cooldown.get(key) ?? 0) > Date.now()) {
    const latest = await deployment(true);
    const target = latest.pool.find((p) => p.enabled && p.id === latest.active);
    if (!target || poolKey(target) === key) throw new Error('缓存库冷却中');
    return operation(poolClient(latest, target), target);
  }
  const run = () => operation(poolClient(config, active), active);
  try {
    return await run();
  } catch (error) {
    let reason = poolError(error);
    if (reason === '连接失败或超时' || reason === '请求限流') {
      await new Promise((resolve) => setTimeout(resolve, 150));
      try {
        return await run();
      } catch (retryError) {
        reason = poolError(retryError);
      }
    }
    const now = Date.now();
    if (!cooldown.has(key) && cooldown.size >= MAX_POOL_COOLDOWN_ENTRIES) {
      for (const [entryKey, until] of cooldown) {
        if (until <= now) cooldown.delete(entryKey);
      }
      while (cooldown.size >= MAX_POOL_COOLDOWN_ENTRIES) {
        const oldestKey = cooldown.keys().next().value;
        if (oldestKey === undefined) break;
        cooldown.delete(oldestKey);
      }
    }
    cooldown.set(key, now + 15000);
    await db.coreStorage().writeDeploymentField('errors', active.id, reason);
    const next = await switchPool(config, active);
    const target = next.pool.find((p) => p.enabled && p.id === next.active);
    if (!target || target.id === active.id)
      throw new Error(reason, { cause: error });
    return operation(poolClient(next, target), target);
  }
}
export async function readPublished<T>(key: string): Promise<T | null> {
  if (!managed()) return null;
  try {
    return await withPool(async ({ redis }, instance) => {
      const pointer = (await snapshotPointers())[poolKey(instance)];
      if (!pointer) return null;
      const entries = await readManifest(redis, pointer);
      return Object.hasOwn(entries, key)
        ? fetchVerified(redis, entries[key])
        : null;
    });
  } catch {
    return null;
  }
}

// 先写不可变内容和清单，两个实例分别确认读回，最后在核心库提交指针。
export async function publishSnapshots(data: Map<string, unknown>) {
  const config = await deployment(true);
  if (!config.active) return;
  if (!data.size || !(await canCompute()))
    throw new Error('无法发布空快照或节点未授权');
  const pointers = await snapshotPointers(true);
  const version = Math.max(
    Date.now(),
    ...Object.values(pointers).map((p) => p.version + 1),
  );
  const entries: Entries = {};
  const blobs = new Map<string, string>();
  for (const [name, value] of data) {
    const raw = encode(value);
    const hash = digest(raw);
    entries[name] = hash;
    blobs.set(hash, raw);
  }
  const manifest = encode({ version, entries });
  const next = { version, manifest: digest(manifest), count: data.size };
  const targets = config.pool.filter(
    (p) => p.enabled && (p.id === config.active || p.id === config.standby),
  );
  const results = await Promise.allSettled(
    targets.map(async (target) => {
      const key = poolKey(target);
      const old = pointers[key];
      const core = db.coreStorage();
      try {
        const { redis } = poolClient(config, target);
        const previous: Entries = old
          ? await readManifest(redis, old, true).catch(() => ({}))
          : {};
        const known = new Set(Object.values(previous));
        const changed = Array.from(blobs).filter(([hash]) => !known.has(hash));
        for (let i = 0; i < changed.length; i += 8) {
          const batch = redis.pipeline();
          for (const [hash, value] of changed.slice(i, i + 8))
            batch.set(prefix + hash, value);
          await batch.exec();
        }
        await redis.set(prefix + next.manifest, manifest);
        try {
          await verifySnapshot(config, target, next);
        } catch (error) {
          if (poolError(error) !== '快照不完整') throw error;
          const missing = Array.from(blobs).filter(([hash]) => known.has(hash));
          for (let i = 0; i < missing.length; i += 8) {
            const batch = redis.pipeline();
            for (const [hash, value] of missing.slice(i, i + 8))
              batch.set(prefix + hash, value);
            await batch.exec();
          }
          await verifySnapshot(config, target, next);
        }
        if (!(await core.commitSnapshot(key, next, config.version)))
          throw new Error('snapshot conflict');
        invalidateSnapshotPointersCache();
        await core.writeDeploymentField('errors', target.id, '');
        cooldown.delete(key);
        if (old) {
          const unused = [
            old.manifest,
            ...Array.from(known).filter((hash) => !blobs.has(hash)),
          ];
          const cleanup = redis.pipeline();
          for (const hash of unused) cleanup.expire(prefix + hash, 3600);
          await cleanup.exec();
        }
      } catch (error) {
        await core.writeDeploymentField('errors', target.id, poolError(error));
        throw error;
      }
    }),
  );
  if (results.some((result) => result.status === 'rejected'))
    throw new Error('缓存库发布失败，请查看实例状态');
}
