import { API_CONFIG, type ApiSite } from '@/lib/config';
import { db } from '@/lib/db';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import {
  pickDefaultSourceCategory,
  type SourceCategoryItem,
  type SourceVideoListResult,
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
  vod_time?: string;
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
 *    → { data: SourceCategoryItem[], freshUntil, consecutiveFailures?, skipProbeUntil? }
 *    唯一写入方为定时任务 probeSourceCapabilities（前台/API 查询严格纯读，绝不回源）：
 *    - 非空 data：分类非空且首分类第 1 页有内容，判定为优质有效源
 *    - 空数组 data：无效分类负缓存（无分类 / 首分类无内容 / 上游异常）
 *    - 连续失败 >= 3 次：设置 skipProbeUntil = now + 24h，一天内不再重复探测
 *
 * 2) source-browser:lists        field = sourceKey|typeId|page
 *    → { data: SourceVideoListResult, freshUntil }
 *    仅缓存非空列表，前台支持 SWR 后台刷新
 *
 * 两个 hash 整 key 滑动 EXPIRE；进程内仅保留列表并发合并与失败冷却两张协调表（非缓存）。
 * ──────────────────────────────────────────────────────────────────────────── */

const CATEGORIES_HASH_KEY = 'source-browser:categories';
const LISTS_HASH_KEY = 'source-browser:lists';

/** 分类缓存软新鲜期：对齐每小时 cron 核验周期，供浏览器派生 Cache-Control */
export const CATEGORIES_SOFT_FRESH_MS = 60 * 60_000;
/** 分类 hash 整 key TTL（48 小时，安全覆盖 24h 失败冷却窗口及每日 cron 场景） */
const CATEGORIES_KEY_TTL_SECONDS = 48 * 60 * 60;
/** 连续无效分类达到该次数后进入 1 天免探测冷却 */
export const CATEGORY_PROBE_MAX_CONSECUTIVE_FAILURES = 3;
/** 连续失败后的免探测冷却时长（1 天） */
export const CATEGORY_PROBE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/** 定时全量核验时的上游并发上限，避免瞬间打满出口连接造成健康源误超时 */
const CATEGORY_PROBE_CONCURRENCY = 6;

const LIST_SOFT_FRESH_MS = 5 * 60_000;
const LIST_KEY_TTL_SECONDS = 6 * 60 * 60;
const LIST_FIELD_MAX_STALE_MS = 6 * 60 * 60 * 1000;

// 分类缓存纯读超时：线上同机房毫秒级命中；跨机 SSH 隧道/弱网下全量 HGETALL
// （41 源约 26KB）实测可达 1.6s+，预算过紧会让前台 API 在慢链路上永远降级为空
const DB_READ_TIMEOUT_MS = 2500;
const BACKGROUND_REFRESH_COOLDOWN_MS = 30_000;

interface CacheEnvelope<T> {
  data: T;
  freshUntil: number;
}

interface CategoryCacheEnvelope extends CacheEnvelope<SourceCategoryItem[]> {
  consecutiveFailures?: number;
  skipProbeUntil?: number;
}

interface CacheEntry<T> {
  value: T;
  freshUntil: number;
  isStale: boolean;
}

export interface CachedSourceCategoryRecord {
  categories: SourceCategoryItem[];
  /** 服务端缓存下次软刷新时间，用于派生浏览器 Cache-Control */
  freshUntil: number;
  /** 连续无效分类（无分类 / 首分类无内容 / 上游异常）次数 */
  consecutiveFailures: number;
  /** 免探测冷却截止时间戳（ms，0 表示不在冷却期） */
  skipProbeUntil: number;
}

export type SourceCategoryProbeResult = CachedSourceCategoryRecord;

export interface ProbeCapabilitiesOptions {
  /** 忽略 24 小时冷却期，强制重测所有源（供手动强制刷新使用） */
  ignoreCooldown?: boolean;
}

const ALL_CATEGORIES_MEM_TTL_MS = 60 * 1000;
const ALL_CATEGORIES_MEM_STALE_MS = 10 * 60 * 1000;

const inflightRefreshes = new Map<string, Promise<CacheEntry<unknown>>>();
const backgroundRefreshFailedUntil = new Map<string, number>();
let cachedAllCategories: Map<string, CachedSourceCategoryRecord> | null = null;
let cachedAllCategoriesLoadedAt = 0;
let allCategoriesInflight: Promise<
  Map<string, CachedSourceCategoryRecord>
> | null = null;
let allCategoriesGeneration = 0;

/** 清理进程内运行态（并发合并/冷却表/分类短缓存，供单元测试使用；缓存本体在 Redis） */
export function clearSourceBrowserMemoryCache(): void {
  inflightRefreshes.clear();
  backgroundRefreshFailedUntil.clear();
  allCategoriesGeneration += 1;
  cachedAllCategories = null;
  cachedAllCategoriesLoadedAt = 0;
  allCategoriesInflight = null;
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

function parseCategoryRecord(raw: unknown): CachedSourceCategoryRecord | null {
  if (raw === null || raw === undefined) return null;

  if (
    typeof raw === 'object' &&
    'data' in raw &&
    'freshUntil' in raw &&
    typeof (raw as CategoryCacheEnvelope).freshUntil === 'number'
  ) {
    const envelope = raw as CategoryCacheEnvelope;
    if (!Array.isArray(envelope.data)) return null;
    const consecutiveFailures =
      typeof envelope.consecutiveFailures === 'number' &&
      Number.isFinite(envelope.consecutiveFailures) &&
      envelope.consecutiveFailures > 0
        ? Math.floor(envelope.consecutiveFailures)
        : 0;
    const skipProbeUntil =
      typeof envelope.skipProbeUntil === 'number' &&
      Number.isFinite(envelope.skipProbeUntil) &&
      envelope.skipProbeUntil > 0
        ? envelope.skipProbeUntil
        : 0;
    return {
      categories: envelope.data,
      freshUntil: envelope.freshUntil,
      consecutiveFailures,
      skipProbeUntil,
    };
  }

  // 兼容旧版无信封包装的分类数组
  if (Array.isArray(raw)) {
    return {
      categories: raw as SourceCategoryItem[],
      freshUntil: Date.now() + 60_000,
      consecutiveFailures: 0,
      skipProbeUntil: 0,
    };
  }

  return null;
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
      .filter(
        (c): c is SourceCategoryItem =>
          c.type_id !== undefined &&
          c.type_id !== null &&
          String(c.type_id).trim() !== '' &&
          Boolean(c.type_name),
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
        ...(r.vod_time ? { updatedAt: String(r.vod_time) } : {}),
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
 * 定时任务核验单个源的分类能力：
 * 分类非空 且 存在一个有内容的一级分类（第 1 页列表非空），二者缺一或上游异常均视为无效分类。
 *
 * 不能只看首个分类：许多苹果CMS站把「电影」「连续剧」这类一级聚合分类做成空壳，
 * 真正的内容挂在「动作片」「喜剧片」等子分类下，只校验首分类会把这些活源误判为死源。
 * 因此按顺序探测前若干个分类，命中后把该分类提到首位——下游默认分类、片源库首屏
 * 都取首项，能直接落在有内容的分类上。
 */
const CATEGORY_VERIFY_MAX_ATTEMPTS = 6;

async function verifySourceCategoriesFromUpstream(
  source: ApiSite,
): Promise<SourceCategoryItem[]> {
  let categories: SourceCategoryItem[];
  try {
    categories = await loadCategoriesFromUpstream(source);
  } catch {
    return [];
  }
  if (categories.length === 0) return [];

  const attempts = Math.min(categories.length, CATEGORY_VERIFY_MAX_ATTEMPTS);
  for (let i = 0; i < attempts; i += 1) {
    try {
      const list = await fetchSourceVideoList(
        source,
        String(categories[i].type_id),
        1,
        { forceRefresh: true },
      );
      if (list.items.length > 0) {
        if (i === 0) return categories;
        // 命中的分类提到首位，保证默认分类与首屏落在有内容的分类上
        return [categories[i], ...categories.filter((_, idx) => idx !== i)];
      }
    } catch {
      // 单分类探测失败继续尝试下一个，全部失败才判定为无效源
    }
  }
  return [];
}

const EMPTY_CATEGORY_RECORD: CachedSourceCategoryRecord = {
  categories: [],
  freshUntil: 0,
  consecutiveFailures: 0,
  skipProbeUntil: 0,
};

/**
 * 仅读定时任务生产的分类缓存（单源 HGET，绝不回源）。
 * 未命中或读取超时返回空数组。
 */
export async function readCachedSourceCategories(
  source: Pick<ApiSite, 'key'>,
): Promise<CachedSourceCategoryRecord> {
  try {
    const raw = await withAbortableTimeout(
      () => db.getCacheHashField(CATEGORIES_HASH_KEY, source.key),
      DB_READ_TIMEOUT_MS,
    );
    return parseCategoryRecord(raw) ?? { ...EMPTY_CATEGORY_RECORD };
  } catch {
    return { ...EMPTY_CATEGORY_RECORD };
  }
}

function refreshAllCachedSourceCategories(): Promise<
  Map<string, CachedSourceCategoryRecord>
> {
  if (allCategoriesInflight) {
    return allCategoriesInflight;
  }

  const generation = allCategoriesGeneration;
  const loadPromise = (async () => {
    const result = new Map<string, CachedSourceCategoryRecord>();
    try {
      const all = await withAbortableTimeout(
        () => db.getCacheHash(CATEGORIES_HASH_KEY),
        DB_READ_TIMEOUT_MS,
      );
      for (const [sourceKey, raw] of Object.entries(all || {})) {
        const parsed = parseCategoryRecord(raw);
        if (parsed) {
          result.set(sourceKey, parsed);
        }
      }
      if (generation === allCategoriesGeneration) {
        cachedAllCategories = result;
        cachedAllCategoriesLoadedAt = Date.now();
      }
      return result;
    } catch {
      // 读取超时/异常时优先沿用上次成功缓存，否则返回空 Map 由上层安全降级
      if (cachedAllCategories && generation === allCategoriesGeneration) {
        return cachedAllCategories;
      }
      return result;
    }
  })();

  allCategoriesInflight = loadPromise;
  void loadPromise
    .catch(() => undefined)
    .finally(() => {
      if (allCategoriesInflight === loadPromise) {
        allCategoriesInflight = null;
      }
    });

  return loadPromise;
}

/**
 * 批量仅读定时任务生产的全部源分类缓存（单次 HGETALL + 进程内 60s SWR，绝不回源）。
 * 供站点列表、TVBox 配置、搜索优质源打分与缓存预热复用，避免每次点击播放都重复阻塞全量 HGETALL。
 */
export async function readAllCachedSourceCategories(): Promise<
  Map<string, CachedSourceCategoryRecord>
> {
  if (cachedAllCategories) {
    const age = Date.now() - cachedAllCategoriesLoadedAt;
    if (age < ALL_CATEGORIES_MEM_TTL_MS) {
      return new Map(cachedAllCategories);
    }
    if (age < ALL_CATEGORIES_MEM_STALE_MS) {
      void refreshAllCachedSourceCategories().catch(() => undefined);
      return new Map(cachedAllCategories);
    }
  }

  const loaded = await refreshAllCachedSourceCategories();
  return new Map(loaded);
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

/** 受限并发执行器 */
async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        await worker(items[index]);
      }
    }),
  );
}

/**
 * 定时能力探测（cron 每小时调用，分类缓存的唯一写入入口）：
 * - 逐源执行「分类非空 + 首分类第 1 页有内容」双核验，结果写回分类 hash；
 * - 若同一源连续 3 次核验无效（无分类 / 首分类无内容 / 上游异常），
 *   标记 skipProbeUntil = now + 24h，之后 1 天内定时任务不再探测它；
 * - 随后清理：孤儿源 field、长期未刷新的列表 field、旧版零散 string key。
 */
export async function probeSourceCapabilities(
  targets: SourceWarmTarget[],
  options?: ProbeCapabilitiesOptions,
): Promise<void> {
  const seenKeys = new Set<string>();
  const uniqueTargets = targets.filter((t) => {
    if (!t.source.api?.trim() || seenKeys.has(t.source.key)) {
      return false;
    }
    seenKeys.add(t.source.key);
    return true;
  });

  let existingRaw: Record<string, unknown> = {};
  try {
    existingRaw = await db.getCacheHash(CATEGORIES_HASH_KEY);
  } catch {
    existingRaw = {};
  }

  await runWithConcurrency(
    uniqueTargets,
    CATEGORY_PROBE_CONCURRENCY,
    async ({ source }) => {
      const prev = parseCategoryRecord(existingRaw[source.key]);
      const now = Date.now();
      if (!options?.ignoreCooldown && prev && prev.skipProbeUntil > now) {
        // 连续无效分类进入 1 天冷却期，期间直接跳过探测，避免反复打坏源
        return;
      }

      const categories = await verifySourceCategoriesFromUpstream(source);
      const writeNow = Date.now();

      let envelope: CategoryCacheEnvelope;
      if (categories.length > 0) {
        envelope = {
          data: categories,
          freshUntil: writeNow + CATEGORIES_SOFT_FRESH_MS,
        };
      } else {
        const nextFailures = (prev?.consecutiveFailures ?? 0) + 1;
        const shouldCooldown =
          nextFailures >= CATEGORY_PROBE_MAX_CONSECUTIVE_FAILURES;
        const skipProbeUntil = shouldCooldown
          ? writeNow + CATEGORY_PROBE_COOLDOWN_MS
          : 0;
        envelope = {
          data: [],
          freshUntil: shouldCooldown
            ? skipProbeUntil
            : writeNow + CATEGORIES_SOFT_FRESH_MS,
          consecutiveFailures: nextFailures,
          ...(shouldCooldown ? { skipProbeUntil } : {}),
        };
      }

      try {
        await db.setCacheHashField(
          CATEGORIES_HASH_KEY,
          source.key,
          envelope,
          CATEGORIES_KEY_TTL_SECONDS,
        );
      } catch {
        // 单源写缓存失败不阻塞其余源核验
      }
    },
  );

  await cleanupSourceBrowserStores(
    new Set(uniqueTargets.map((t) => t.source.key)),
  );
  allCategoriesGeneration += 1;
  cachedAllCategories = null;
  cachedAllCategoriesLoadedAt = 0;
  allCategoriesInflight = null;
}

/**
 * 存储清理：孤儿源 field、过期列表 field、旧版零散 string key（含旧版 tvbox 分类 key）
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

  // 旧版按源/按页拆分的 string key 一次性收敛清理（含旧版 tvbox:cats:*）。
  // 注意：keys 返回的是带 cache: 前缀的原始 Redis key，deleteCache 会再拼前缀，需先剥离
  for (const pattern of ['cache:source-browser-*', 'cache:tvbox:cats:*']) {
    try {
      const legacyKeys = await db.keys(pattern);
      await Promise.allSettled(
        legacyKeys.map((k) =>
          db.deleteCache(k.startsWith('cache:') ? k.slice('cache:'.length) : k),
        ),
      );
    } catch {
      // 清理失败不影响主流程
    }
  }
}

/**
 * 预热片源默认分类首屏列表（供定时 cron 在能力核验之后调用）。
 * 分类严格读取定时任务已生成的缓存，不再重复回源拉取分类。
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
  if (uniqueTargets.length === 0) return;

  const cachedCategoriesMap = await readAllCachedSourceCategories();

  await Promise.allSettled(
    uniqueTargets.map(async ({ source, isAdult, maxWarmCategories = 1 }) => {
      const categories = cachedCategoriesMap.get(source.key)?.categories ?? [];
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
