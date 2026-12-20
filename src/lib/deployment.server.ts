import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} from 'node:crypto';

import { db } from './db';
import {
  type CacheKind,
  type Capability,
  defaultTtl,
  type Deployment,
  effectivePolicy,
  initialDeployment,
  type Mode,
  type NodeInfo,
  type PublicRoutes,
  type SiteLine,
} from './deployment';

export interface StoredDeployment extends Deployment {
  secrets: Record<string, string>;
}
export function nodeMode(): Mode {
  return process.env.SERVER_MODE && process.env.SERVER_MODE !== 'full'
    ? 'lite'
    : 'full';
}
export function nodeId() {
  return (
    process.env.NODE_ID?.trim() || (nodeMode() === 'full' ? 'default' : 'lite')
  );
}
export function managed() {
  return Boolean(
    process.env.NODE_ID ||
    process.env.SERVER_MODE ||
    process.env.CACHE_STORAGE_TYPE === 'upstash-pool',
  );
}
export function validId(id: string) {
  return (
    typeof id === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(id) &&
    !(id in Object.prototype)
  );
}
export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
// 由目标域名签发，限定发起站、绑定节点与当前配置版本，避免复用换绑前的验证结果。
export function lineProof(
  line: SiteLine,
  from: string,
  version: number,
  minute = Math.floor(Date.now() / 60000),
) {
  const secret = process.env.PASSWORD;
  if (!secret) throw new Error('缺少站点签名配置');
  return createHmac('sha256', secret)
    .update(
      JSON.stringify([
        'line-check',
        line.id,
        line.url,
        line.node,
        from,
        version,
        minute,
      ]),
    )
    .digest('base64url');
}
function key() {
  const secret = process.env.POOL_ENCRYPTION_KEY;
  if (!secret?.trim()) throw new Error('缺少 POOL_ENCRYPTION_KEY');
  return createHash('sha256').update(secret).digest();
}
export function encryptToken(id: string, token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
export function decryptToken(config: StoredDeployment, id: string) {
  const data = Buffer.from(config.secrets[id], 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([
    cipher.update(data.subarray(28)),
    cipher.final(),
  ]).toString();
}
let cached: { until: number; id: string; config: StoredDeployment } | undefined;
let loading: Promise<StoredDeployment> | undefined;
let routesCache:
  | { until: number; id: string; routes: PublicRoutes }
  | undefined;
let routesLoading: Promise<PublicRoutes> | undefined;
let lastSeen = 0;
export async function saveDeployment(config: StoredDeployment) {
  const next = { ...config, version: config.version + 1 };
  if (!(await db.coreStorage().updateDeployment(config.version, next)))
    return false;
  cached = { until: Date.now() + 20000, id: nodeId(), config: next };
  routesCache = undefined;
  return true;
}
async function loadDeployment() {
  const core = db.coreStorage();
  const id = nodeId();
  if (!validId(id)) throw new Error('无效 NODE_ID');
  const now = Date.now();
  if (now - lastSeen >= 20000) {
    const info: NodeInfo = {
      mode: nodeMode(),
      seen: now,
      storage: process.env.CACHE_STORAGE_TYPE || 'core',
    };
    await core.writeDeploymentField('nodes', id, info);
    lastSeen = now;
  }
  let config = await core.readDeploymentValue<StoredDeployment>('config');
  // 首个完整节点通过版本比较领取执行权，其他节点沿用核心库的决定。
  if (!config?.executor && nodeMode() === 'full') {
    await saveDeployment({
      ...initialDeployment,
      secrets: {},
      ...config,
      executor: id,
    });
    config = await core.readDeploymentValue<StoredDeployment>('config');
    if (!config) throw new Error('初始化节点配置失败');
  }
  const result = config ?? { ...initialDeployment, secrets: {} };
  if (cached?.id === id && cached.config.version > result.version) {
    if (Date.now() >= cached.until) throw new Error('节点配置版本异常');
    return cached.config;
  }
  cached = { until: now + 20000, id, config: result };
  routesCache = undefined;
  return cached.config;
}
export async function deployment(fresh = false): Promise<StoredDeployment> {
  if (!managed())
    return { ...initialDeployment, executor: nodeId(), secrets: {} };
  if (fresh) return loadDeployment();
  if (cached && cached.id === nodeId() && Date.now() < cached.until)
    return cached.config;
  loading ??= loadDeployment().finally(() => {
    loading = undefined;
  });
  return loading;
}
async function loadPublicRoutes(fresh: boolean): Promise<PublicRoutes> {
  const { lines, routing, version } = await deployment(fresh);
  const nodes = lines.length
    ? await db.coreStorage().readDeploymentHash<NodeInfo>('nodes')
    : {};
  const result: PublicRoutes = {
    version,
    routing,
    lines: lines
      .filter((line) => line.enabled && line.verified && nodes[line.node])
      .map((line) => ({ ...line, mode: nodes[line.node].mode }))
      .sort((a, b) => a.priority - b.priority),
  };
  const until =
    cached && cached.id === nodeId() ? cached.until : Date.now() + 20000;
  routesCache = { until, id: nodeId(), routes: result };
  return result;
}
export async function publicRoutes(fresh = false): Promise<PublicRoutes> {
  if (!managed()) {
    return {
      version: 0,
      routing: initialDeployment.routing,
      lines: [],
    };
  }
  if (fresh) return loadPublicRoutes(true);
  if (
    routesCache &&
    routesCache.id === nodeId() &&
    Date.now() < routesCache.until
  ) {
    return routesCache.routes;
  }
  routesLoading ??= loadPublicRoutes(false).finally(() => {
    routesLoading = undefined;
  });
  return routesLoading;
}
export async function policy() {
  return effectivePolicy(await deployment(), nodeId(), nodeMode());
}
export async function permits(capability: Capability) {
  try {
    return (await policy()).allow[capability];
  } catch {
    return false;
  }
}
export async function canCompute(fresh = false) {
  if (nodeMode() !== 'full') return false;
  try {
    return (await deployment(fresh)).executor === nodeId();
  } catch {
    return false;
  }
}
export async function cacheSeconds(kind: CacheKind) {
  const config = await deployment();
  const ttl = effectivePolicy(config, nodeId(), nodeMode()).ttl[kind];
  const retention = Math.max(
    ttl,
    config.global.ttl?.[kind] ?? defaultTtl[kind],
    ...Object.values(config.overrides).map((o) => o.ttl?.[kind] ?? 0),
  );
  return { ttl, retention };
}

export async function readPolicyCache<T>(
  kind: 'metadata' | 'suggestions',
  key: string,
): Promise<T | null> {
  if (!managed()) return null;
  const { ttl } = await cacheSeconds(kind);
  if (!ttl) return null;
  const entry = await db.getCache(kind + ':' + digest(key));
  return entry && entry.written + ttl * 1000 > Date.now() ? entry.data : null;
}
export async function writePolicyCache(
  kind: 'metadata' | 'suggestions',
  key: string,
  data: unknown,
) {
  if (!managed()) return;
  const { ttl, retention } = await cacheSeconds(kind);
  if (ttl)
    await db
      .setCache(
        kind + ':' + digest(key),
        { data, written: Date.now() },
        retention,
      )
      .catch(() => undefined);
}

export async function withLease<T>(
  name: string,
  operation: () => Promise<T>,
  waitMs = 0,
): Promise<T | undefined> {
  const core = db.coreStorage();
  const holder = randomUUID();
  const seconds = 60;
  const deadline = Date.now() + waitMs;
  while (!(await core.lease(name, holder, seconds, 'claim'))) {
    if (Date.now() >= deadline) return undefined;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  const timer = setInterval(() => {
    void core.lease(name, holder, seconds, 'extend').catch(() => false);
  }, 20000);
  try {
    return await operation();
  } finally {
    clearInterval(timer);
    await core.lease(name, holder, seconds, 'release').catch(() => false);
  }
}
