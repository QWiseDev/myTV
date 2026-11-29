import { type ApiSite, API_CONFIG } from '@/lib/config';
import { db } from '@/lib/db';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import {
  type SourceCategoryItem,
  type SourceVideoListResult,
  pickDefaultSourceCategory,
} from '@/lib/source-browser-shared';

export type {
  SourceCategoryItem,
  SourceVideoItem,
  SourceVideoListResult,
} from '@/lib/source-browser-shared';

export interface SourceFetchOptions {
  /** 跳过现有缓存并直接回源刷新（供 cron 预热等后台任务使用） */
  forceRefresh?: boolean;
}

export interface SourceWarmTarget {
  source: ApiSite;
  isAdult?: boolean;
  /** 除默认分类外，最多预热前 N 个分类的第 1 页（默认 1） */
  maxWarmCategories?: number;
}

type AppleCMSClass = {
  type_id?: string | number;
  typeid?: string | number;
  id?: string | number;
  type_name?: string;
  typename?: string;
  name?: string;
};

type AppleCMSItem = {
  vod_id?: string | number;
  id?: string | number;
  vod_name?: string;
  title?: string;
  vod_pic?: string;
  pic?: string;
  vod_year?: string;
  year?: string;
  type_name?: string;
  vod_remarks?: string;
  remarks?: string;
};

type AppleCMSVideoListResponse = {
  list?: AppleCMSItem[];
  data?: AppleCMSItem[];
  page?: number | string;
  pagecount?: number | string;
  pageCount?: number | string;
  total?: number | string;
  limit?: number | string;
  pageSize?: number | string;
};

export class SourceUpstreamError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'SourceUpstreamError';
    this.status = status;
  }
}

/* ────────────────────────────────────────────────────────────────────────────
 * 缓存存储设计：全部走 Redis，仅 2 个 hash 聚合 key（避免 key 泛滥）
 *
 * 1) source-browser:categories   field = sourceKey
 *    → { data: SourceCategoryItem[], freshUntil }
 *    空数组表示「无分类查询能力」负缓存（上游无 class / 首分类无返回 / 上游异常），
 *    片源库据此隐藏该源；软过期后由后台复测/每小时核验自愈
 *
 * 2) source-browser:lists        field = sourceKey|typeId|page
 *    → { data: SourceVideoListResult, freshUntil }
 *    仅缓存非空列表
 *
 * 两个 hash 整 key 滑动 EXPIRE（cron 每小时核验写回时续期）；
 * softFresh 过的数据立即返回并触发后台复测（SWR），进程内仅保留
 * 并发合并与失败冷却两张协调表（非缓存）。
 * ──────────────────────────────────────────────────────────────────────────── */

const CATEGORIES_HASH_KEY = 'source-browser:categories';
const LISTS_HASH_KEY = 'source-browser:lists';

const CATEGORIES_SOFT_FRESH_MS = 10 * 60_000;
const CATEGORIES_KEY_TTL_SECONDS = 6 * 60 * 60;
const LIST_SOFT_FRESH_MS = 5 * 60_000;
const LIST_KEY_TTL_SECONDS = 6 * 60 * 60;
const LIST_FIELD_MAX_STALE_MS = 6 * 60 * 60 * 1000;

const DB_READ_TIMEOUT_MS = 500;
const BACKGROUND_REFRESH_COOLDOWN_MS = 30_000;

interface CacheEnvelope<T> {
  data: T;
  freshUntil: number;
}

interface CacheEntry<T> {
  value: T;
  freshUntil: number;
  isStale: boolean;
}

const inflightRefreshes = new Map<string, Promise<CacheEntry<unknown>>>();
const backgroundRefreshFailedUntil = new Map<string, number>();

/** 清理进程内运行态（并发合并/冷却表，供单元测试使用；缓存本体在 Redis） */
export function clearSourceBrowserMemoryCache(): void {
  inflightRefreshes.clear();
  backgroundRefreshFailedUntil.clear();
}

function parseCacheEnvelope<T>(
  raw: unknown,
  isCacheable: (value: T) => boolean,
): CacheEntry<T> | null {
  if (raw === null || raw === undefined) return null;

  if (
    typeof raw === 'object' &&
    'data' in raw &&
    'freshUntil' in raw &&
    typeof (raw as CacheEnvelope<T>).freshUntil === 'number'
  ) {
    const envelope = raw as CacheEnvelope<T>;
    if (!isCacheable(envelope.data)) return null;
    return {
      value: envelope.data,
      freshUntil: envelope.freshUntil,
      isStale: Date.now() >= envelope.freshUntil,
    };
  }

  // 兼容旧版无信封包装的缓存结构，视为新鲜命中，避免无谓二次回源
  const legacyValue = raw as T;
  if (!isCacheable(legacyValue)) return null;
  return {
    value: legacyValue,
    freshUntil: Date.now() + 60_000,
    isStale: false,
  };
}

async function readHashEntry<T>(
  storeKey: string,
  field: string,
  isCacheable: (value: T) => boolean,
): Promise<CacheEntry<T> | null> {
  try {
    const raw = await withAbortableTimeout(
      () => db.getCacheHashField(storeKey, field),
      DB_READ_TIMEOUT_MS,
    );
    return parseCacheEnvelope<T>(raw, isCacheable);
  } catch {
    return null;
  }
}

async function writeHashEntry<T>(
  storeKey: string,
  field: string,
  value: T,
  softFreshMs: number,
  ttlSeconds: number,
): Promise<number> {
  const freshUntil = Date.now() + softFreshMs;
  const envelope: CacheEnvelope<T> = { data: value, freshUntil };
  try {
    await db.setCacheHashField(storeKey, field, envelope, ttlSeconds);
  } catch {
    // 写失败不阻塞调用方返回
  }
  return freshUntil;
}

const runtimeKey = (storeKey: string, field: string) => `${storeKey}|${field}`;

function refreshHashEntry<T>(config: {
  storeKey: string;
  field: string;
  softFreshMs: number;
  ttlSeconds: number;
  loader: () => Promise<T>;
  isCacheable: (value: T) => boolean;
}): Promise<CacheEntry<T>> {
  const key = runtimeKey(config.storeKey, config.field);
  const existing = inflightRefreshes.get(key);
  if (existing) {
    return existing as Promise<CacheEntry<T>>;
  }

  const task = (async () => {
    const value = await config.loader();
    if (!config.isCacheable(value)) {
      // 不可缓存（如空列表页）：只返回，不落库
      return { value, freshUntil: 0, isStale: true } as CacheEntry<T>;
    }
    const freshUntil = await writeHashEntry(
      config.storeKey,
      config.field,
      value,
      config.softFreshMs,
      config.ttlSeconds,
    );
    backgroundRefreshFailedUntil.delete(key);
    return { value, freshUntil, isStale: false };
  })().finally(() => {
    if (inflightRefreshes.get(key) === task) {
      inflightRefreshes.delete(key);
    }
  });

  inflightRefreshes.set(key, task);
  return task;
}

function triggerBackgroundRefresh<T>(config: {
  storeKey: string;
  field: string;
  softFreshMs: number;
  ttlSeconds: number;
  loader: () => Promise<T>;
  isCacheable: (value: T) => boolean;
}): void {
  const key = runtimeKey(config.storeKey, config.field);
  const failedUntil = backgroundRefreshFailedUntil.get(key) ?? 0;
  if (Date.now() < failedUntil) {
    return;
  }

  void refreshHashEntry(config)
    .then((entry) => {
      if (!config.isCacheable(entry.value)) {
        backgroundRefreshFailedUntil.set(
          key,
          Date.now() + BACKGROUND_REFRESH_COOLDOWN_MS,
        );
      }
    })
    .catch(() => {
      backgroundRefreshFailedUntil.set(
        key,
        Date.now() + BACKGROUND_REFRESH_COOLDOWN_MS,
      );
    });
}

async function readThroughHashEntry<T>(config: {
  storeKey: string;
  field: string;
  softFreshMs: number;
  ttlSeconds: number;
  loader: () => Promise<T>;
  isCacheable: (value: T) => boolean;
  forceRefresh?: boolean;
}): Promise<CacheEntry<T>> {
  if (!config.forceRefresh) {
    const entry = await readHashEntry<T>(
      config.storeKey,
      config.field,
      config.isCacheable,
    );
    if (entry) {
      if (entry.isStale) {
        triggerBackgroundRefresh(config);
      }
      return entry;
    }
  }
  return refreshHashEntry(config);
}

/**
 * 从上游拉取片源分类列表（苹果 CMS ac=list 协议）
 */
async function loadCategoriesFromUpstream(
  source: ApiSite,
): Promise<SourceCategoryItem[]> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${source.api}?ac=list`, {
      headers: API_CONFIG.search.headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new SourceUpstreamError(res.status, `上游返回错误: ${res.status}`);
    }
    const data = (await res.json()) as { class?: AppleCMSClass[] };
    const classes: AppleCMSClass[] = Array.isArray(data.class)
      ? data.class
      : [];
    return classes
      .map((c) => ({
        type_id: c.type_id ?? c.typeid ?? c.id,
        type_name: c.type_name ?? c.typename ?? c.name,
      }))
      .filter((c): c is SourceCategoryItem =>
        Boolean(c.type_id && c.type_name),
      );
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 从上游拉取片源分类下影片列表（苹果 CMS ac=videolist 协议）
 */
async function loadVideoListFromUpstream(
  source: ApiSite,
  typeId: string,
  page: number,
): Promise<SourceVideoListResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  try {
    const url = `${source.api}?ac=videolist&t=${encodeURIComponent(
      typeId,
    )}&pg=${page}`;
    const res = await fetch(url, {
      headers: API_CONFIG.search.headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new SourceUpstreamError(res.status, `上游返回错误: ${res.status}`);
    }
    const data = (await res.json()) as AppleCMSVideoListResponse;
    const list: AppleCMSItem[] = Array.isArray(data.list)
      ? data.list
      : Array.isArray(data.data)
        ? data.data
        : [];
    const items = list
      .map((r) => ({
        id: String(r.vod_id ?? r.id ?? ''),
        title: String(r.vod_name ?? r.title ?? ''),
        poster: String(r.vod_pic ?? r.pic ?? ''),
        year: String(r.vod_year ?? r.year ?? ''),
        type_name: String(r.type_name ?? ''),
        remarks: String(r.vod_remarks ?? r.remarks ?? ''),
      }))
      .filter((r) => r.id && r.title);

    return {
      items,
      meta: {
        page: Number(data.page ?? page),
        pagecount: Number(data.pagecount ?? data.pageCount ?? 1),
        total: Number(data.total ?? items.length),
        limit: Number(data.limit ?? data.pageSize ?? 0),
      },
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 分类缓存的全量核验 loader：分类非空 且 第一个分类的影片列表有返回，
 * 二者缺一即写入空数组（无能力负缓存）。上游异常同样视为无能力。
 */
function createVerifiedCategoriesLoader(
  source: ApiSite,
  forceRefresh?: boolean,
): () => Promise<SourceCategoryItem[]> {
  return async () => {
    let categories: SourceCategoryItem[];
    try {
      categories = await loadCategoriesFromUpstream(source);
    } catch {
      return [];
    }
    if (categories.length === 0) return [];
    try {
      const list = await fetchSourceVideoList(
        source,
        String(categories[0].type_id),
        1,
        { forceRefresh },
      );
      return list.items.length > 0 ? categories : [];
    } catch {
      return [];
    }
  };
}

const categoryHashConfig = (source: ApiSite, forceRefresh?: boolean) => ({
  storeKey: CATEGORIES_HASH_KEY,
  field: source.key,
  softFreshMs: CATEGORIES_SOFT_FRESH_MS,
  ttlSeconds: CATEGORIES_KEY_TTL_SECONDS,
  loader: createVerifiedCategoriesLoader(source, forceRefresh),
  isCacheable: (value: SourceCategoryItem[]) => Array.isArray(value),
  forceRefresh,
});

/**
 * 获取片源分类列表（Redis hash SWR 缓存 + 并发请求合并）。
 * 返回值是经过「首分类列表可用性」核验的分类；源失去能力时返回空数组。
 */
export async function fetchSourceCategories(
  source: ApiSite,
  options?: SourceFetchOptions,
): Promise<SourceCategoryItem[]> {
  const entry = await readThroughHashEntry(
    categoryHashConfig(source, options?.forceRefresh),
  );
  return entry.value;
}

export interface SourceCategoryProbeResult {
  categories: SourceCategoryItem[];
  /** 服务端缓存下次软刷新时间，用于派生浏览器 Cache-Control */
  freshUntil: number;
}

const CAPABILITY_PROBE_BUDGET_MS = 3500;

/**
 * 探测片源「分类查询」能力（供片源库过滤无分类的源）：
 * - 非空 categories：核验通过
 * - 空 categories：核验失败（无分类 / 首分类无返回 / 上游异常），已负缓存
 * - null：探测超时未决（后台核验继续，完成后落 Redis 自愈）
 */
export async function probeSourceCategories(
  source: ApiSite,
  options?: SourceFetchOptions,
): Promise<SourceCategoryProbeResult | null> {
  const raced = await Promise.race([
    readThroughHashEntry(categoryHashConfig(source, options?.forceRefresh)),
    new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), CAPABILITY_PROBE_BUDGET_MS);
    }),
  ]).catch(() => null);
  if (!raced) return null;
  return { categories: raced.value, freshUntil: raced.freshUntil };
}

/**
 * 仅读缓存的分类列表（片源库分类展示用，绝不回源）：
 * 分类数据由 cron 每小时全量核验刷新进 Redis，未命中返回空数组。
 */
export async function readCachedSourceCategories(
  source: ApiSite,
): Promise<SourceCategoryProbeResult> {
  const entry = await readHashEntry<SourceCategoryItem[]>(
    CATEGORIES_HASH_KEY,
    source.key,
    (value) => Array.isArray(value),
  );
  if (!entry) {
    return { categories: [], freshUntil: 0 };
  }
  return { categories: entry.value, freshUntil: entry.freshUntil };
}

export interface SourceVideoListMetaResult {
  result: SourceVideoListResult;
  /** 服务端缓存下次软刷新时间，用于派生浏览器 Cache-Control */
  freshUntil: number;
}

/**
 * 获取片源分类下影片列表（Redis hash SWR 缓存 + 并发请求合并）
 */
export async function fetchSourceVideoListMeta(
  source: ApiSite,
  typeId: string,
  page: number,
  options?: SourceFetchOptions,
): Promise<SourceVideoListMetaResult> {
  const entry = await readThroughHashEntry<SourceVideoListResult>({
    storeKey: LISTS_HASH_KEY,
    field: `${source.key}|${typeId}|${page}`,
    softFreshMs: LIST_SOFT_FRESH_MS,
    ttlSeconds: LIST_KEY_TTL_SECONDS,
    forceRefresh: options?.forceRefresh,
    loader: () => loadVideoListFromUpstream(source, typeId, page),
    isCacheable: (result) => result.items.length > 0,
  });
  return { result: entry.value, freshUntil: entry.freshUntil };
}

export async function fetchSourceVideoList(
  source: ApiSite,
  typeId: string,
  page: number,
  options?: SourceFetchOptions,
): Promise<SourceVideoListResult> {
  return (await fetchSourceVideoListMeta(source, typeId, page, options)).result;
}

/**
 * 定时能力探测（cron 每小时调用）：逐源强制重跑「分类 + 首分类列表」全量核验，
 * 结果写回分类 hash（失去能力的源被负缓存，片源库隐藏）。
 * 随后清理：孤儿源 field、长期未刷新的列表 field、旧版零散 string key。
 */
export async function probeSourceCapabilities(
  targets: SourceWarmTarget[],
): Promise<void> {
  const seenKeys = new Set<string>();
  const uniqueTargets = targets.filter((t) => {
    if (!t.source.api?.trim() || seenKeys.has(t.source.key)) {
      return false;
    }
    seenKeys.add(t.source.key);
    return true;
  });

  await Promise.allSettled(
    uniqueTargets.map(({ source }) =>
      fetchSourceCategories(source, { forceRefresh: true }).catch(
        () => undefined,
      ),
    ),
  );

  await cleanupSourceBrowserStores(
    new Set(uniqueTargets.map((t) => t.source.key)),
  );
}

/**
 * 存储清理：孤儿源 field、过期列表 field、旧版零散 string key
 */
async function cleanupSourceBrowserStores(
  validKeys: Set<string>,
): Promise<void> {
  try {
    const categories = await db.getCacheHash(CATEGORIES_HASH_KEY);
    for (const field of Object.keys(categories)) {
      if (!validKeys.has(field)) {
        await db
          .deleteCacheHashField(CATEGORIES_HASH_KEY, field)
          .catch(() => undefined);
      }
    }
  } catch {
    // 清理失败不影响主流程
  }

  try {
    const lists = await db.getCacheHash(LISTS_HASH_KEY);
    const cutoff = Date.now() - LIST_FIELD_MAX_STALE_MS;
    for (const [field, raw] of Object.entries(lists)) {
      // field 形如 sourceKey|typeId|page：孤儿源整个前缀清理，其余按过期时间清理
      const owner = field.split('|')[0];
      const freshUntil =
        raw && typeof raw === 'object'
          ? (raw as CacheEnvelope<unknown>).freshUntil
          : 0;
      if (!validKeys.has(owner) || !freshUntil || freshUntil < cutoff) {
        await db
          .deleteCacheHashField(LISTS_HASH_KEY, field)
          .catch(() => undefined);
      }
    }
  } catch {
    // 清理失败不影响主流程
  }

  // 旧版按源/按页拆分的 string key 一次性收敛清理。
  // 注意：keys 返回的是带 cache: 前缀的原始 Redis key，deleteCache 会再拼前缀，需先剥离
  try {
    const legacyKeys = await db.keys('cache:source-browser-*');
    await Promise.allSettled(
      legacyKeys.map((k) =>
        db.deleteCache(k.startsWith('cache:') ? k.slice('cache:'.length) : k),
      ),
    );
  } catch {
    // 清理失败不影响主流程
  }
}

/**
 * 预热片源分类及默认分类首屏列表（供启动/定时 cron 调用）。
 * 不同源并发执行，单源失败不影响其余源。
 */
export async function warmSourceBrowserSources(
  targets: SourceWarmTarget[],
): Promise<void> {
  const seenKeys = new Set<string>();
  const uniqueTargets = targets.filter((t) => {
    if (!t.source.api?.trim() || seenKeys.has(t.source.key)) {
      return false;
    }
    seenKeys.add(t.source.key);
    return true;
  });

  await Promise.allSettled(
    uniqueTargets.map(async ({ source, isAdult, maxWarmCategories = 1 }) => {
      const categories = await fetchSourceCategories(source, {
        forceRefresh: true,
      });
      const defaultCategory = pickDefaultSourceCategory(
        categories,
        Boolean(isAdult),
      );
      if (!defaultCategory) return;

      const limit = Math.max(1, maxWarmCategories);
      const categoriesToWarm = [
        defaultCategory,
        ...categories.filter((c) => c.type_id !== defaultCategory.type_id),
      ].slice(0, limit);

      for (const category of categoriesToWarm) {
        try {
          // 非 force 走 SWR：首个分类刚被能力核验刷新过会直接命中，
          // 缺失/过期的分类回源补齐
          await fetchSourceVideoList(source, String(category.type_id), 1);
        } catch {
          // 单分类预热失败不阻塞同源其余分类预热
        }
      }
    }),
  );
}
