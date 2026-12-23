import { API_CONFIG, type ApiSite } from '@/lib/config';
import { db } from '@/lib/db';
import { dedupeInFlight } from '@/lib/dedupe-in-flight';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import { retainBackgroundTask } from '@/lib/request-scope';
import {
  pickDefaultSourceCategory,
  type SourceCategoryItem,
  type SourceVideoListResult,
} from '@/lib/source-browser-shared';

import { readPublished } from './cache-pool.server';
import {
  cacheSeconds,
  canCompute,
  digest,
  managed,
  policy,
} from './deployment.server';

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
 *    定时核验全量更新，浏览入口仅在缺少分类时补齐授权范围内的源：
 *    - 非空 data：分类非空且首分类第 1 页有内容，判定为优质有效源
 *    - 空数组 data：无效分类负缓存（无分类 / 首分类无内容 / 上游异常）
 *    - 连续失败 >= 3 次：设置 skipProbeUntil = now + 24h，一天内不再重复探测
 *
 * 2) source-browser:lists        field = sourceKey|typeId|page
 *    → { data: SourceVideoListResult, freshUntil }
 *    仅缓存非空列表，前台支持 SWR 后台刷新
 *
 * 两个 hash 整 key 滑动 EXPIRE；进程内合并并发读和刷新，保留失败冷却及分类短缓存。
 * ──────────────────────────────────────────────────────────────────────────── */

const CATEGORIES_HASH_KEY = 'source-browser:categories';
const LISTS_HASH_KEY = 'source-browser:lists';

/** 浏览器缓存期限和无效分类首次重试间隔 */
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
  fingerprint?: string;
  written?: number;
  data: T;
  freshUntil: number;
}

interface CategoryCacheEnvelope extends CacheEnvelope<SourceCategoryItem[]> {
  consecutiveFailures?: number;
  skipProbeUntil?: number;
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

const inflightReads = new Map<
  string,
  Promise<SourceVideoListMetaResult | null>
>();
const inflightRefreshes = new Map<string, Promise<SourceVideoListMetaResult>>();
const backgroundRefreshFailedUntil = new Map<string, number>();
let cachedAllCategories: Map<string, CachedSourceCategoryRecord> | null = null;
let cachedAllCategoriesLoadedAt = 0;
let allCategoriesInflight: Promise<
  Map<string, CachedSourceCategoryRecord>
> | null = null;
let allCategoriesGeneration = 0;

/** 清理进程内运行态（并发合并/冷却表/分类短缓存，供单元测试使用；缓存本体在 Redis） */
export function clearSourceBrowserMemoryCache(): void {
  inflightProbes.clear();
  inflightReads.clear();
  inflightRefreshes.clear();
  backgroundRefreshFailedUntil.clear();
  allCategoriesGeneration += 1;
  cachedAllCategories = null;
  cachedAllCategoriesLoadedAt = 0;
  allCategoriesInflight = null;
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

function readCachedList(
  field: string,
  api: string,
): Promise<SourceVideoListMetaResult | null> {
  return dedupeInFlight(
    inflightReads,
    JSON.stringify([field, api]),
    async () => {
      try {
        const worker = !managed() || (await canCompute());
        const published = worker
          ? null
          : await readPublished<CacheEnvelope<SourceVideoListResult>>(
              'list:' + field,
            );
        const raw = worker
          ? await withAbortableTimeout(
              () => db.getCacheHashField(LISTS_HASH_KEY, field),
              DB_READ_TIMEOUT_MS,
            )
          : (published ?? (await db.getCacheHashField(LISTS_HASH_KEY, field)));
        if (managed() && raw?.fingerprint !== digest(api)) return null;
        if (!raw || typeof raw !== 'object') return null;
        // 旧版直接存列表，沿用一分钟新鲜期。
        const { data, freshUntil } =
          'data' in raw &&
          'freshUntil' in raw &&
          typeof raw.freshUntil === 'number'
            ? (raw as CacheEnvelope<SourceVideoListResult>)
            : {
                data: raw as SourceVideoListResult,
                freshUntil: Date.now() + 60_000,
              };
        if (!data?.items?.length) return null;
        const expires = managed()
          ? Number(raw.written) + (await policy()).ttl.lists * 1000
          : freshUntil;
        if (!worker && !published && expires <= Date.now()) return null;
        return { result: data, freshUntil: expires };
      } catch {
        return null;
      }
    },
  );
}

function refreshList(
  field: string,
  loader: () => Promise<SourceVideoListResult>,
  api: string,
) {
  return dedupeInFlight(
    inflightRefreshes,
    JSON.stringify([field, api]),
    async () => {
      const result = await loader();
      if (!result.items.length) return { result, freshUntil: 0 };
      const limits = managed() ? await cacheSeconds('lists') : null;
      const freshUntil =
        Date.now() + (limits ? limits.ttl * 1000 : LIST_SOFT_FRESH_MS);
      try {
        await db.setCacheHashField(
          LISTS_HASH_KEY,
          field,
          {
            data: result,
            freshUntil,
            ...(limits
              ? { written: Date.now(), fingerprint: digest(api) }
              : {}),
          },
          Math.max(LIST_KEY_TTL_SECONDS, limits?.retention ?? 0),
        );
      } catch {
        // 仍然返回上游影片，核验任务通过新鲜期为零识别未落库的非空列表。
        return { result, freshUntil: 0 };
      }
      backgroundRefreshFailedUntil.delete(field);
      return { result, freshUntil };
    },
  );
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
): Promise<{ categories: SourceCategoryItem[]; listWriteFailed: boolean }> {
  const invalid = { categories: [], listWriteFailed: false };
  let categories: SourceCategoryItem[];
  try {
    categories = await loadCategoriesFromUpstream(source);
  } catch {
    return invalid;
  }
  if (categories.length === 0) return invalid;

  const attempts = Math.min(categories.length, CATEGORY_VERIFY_MAX_ATTEMPTS);
  for (let i = 0; i < attempts; i += 1) {
    try {
      const { result, freshUntil } = await fetchSourceVideoListMeta(
        source,
        String(categories[i].type_id),
        1,
        { forceRefresh: true },
      );
      if (result.items.length > 0) {
        // 命中的分类提到首位，保证默认分类与首屏落在有内容的分类上
        if (i > 0) categories.unshift(...categories.splice(i, 1));
        return { categories, listWriteFailed: freshUntil === 0 };
      }
    } catch {
      // 单分类探测失败继续尝试下一个，全部失败才判定为无效源
    }
  }
  return invalid;
}

const EMPTY_CATEGORY_RECORD: CachedSourceCategoryRecord = {
  categories: [],
  freshUntil: 0,
  consecutiveFailures: 0,
  skipProbeUntil: 0,
};

/**
 * 仅读取已有的分类缓存（单源 HGET，绝不回源）。
 * 未命中或读取超时返回空数组。
 */
export async function readCachedSourceCategories(
  source: Pick<ApiSite, 'key' | 'api'>,
): Promise<CachedSourceCategoryRecord> {
  try {
    if (managed() && !(await canCompute()))
      return (
        (await getBrowsableCategories([source as ApiSite])).get(source.key) ?? {
          ...EMPTY_CATEGORY_RECORD,
        }
      );
    const raw = await withAbortableTimeout(
      () => db.getCacheHashField(CATEGORIES_HASH_KEY, source.key),
      DB_READ_TIMEOUT_MS,
    );
    if (managed() && raw?.fingerprint !== digest(source.api))
      return { ...EMPTY_CATEGORY_RECORD };
    if (managed() && raw?.written)
      raw.freshUntil = raw.written + (await policy()).ttl.categories * 1000;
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
      const all =
        managed() && !(await canCompute())
          ? await readPublished<Record<string, CategoryCacheEnvelope>>(
              'categories',
            )
          : await withAbortableTimeout(
              () => db.getCacheHash(CATEGORIES_HASH_KEY, true),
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
 * 批量读取全部源分类缓存（单次 HGETALL + 进程内 60s SWR，绝不回源）。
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
      retainBackgroundTask(refreshAllCachedSourceCategories());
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
const MAX_BACKGROUND_REFRESH_COOLDOWN_ENTRIES = 512;

function markBackgroundRefreshCooldown(field: string) {
  const now = Date.now();
  if (
    !backgroundRefreshFailedUntil.has(field) &&
    backgroundRefreshFailedUntil.size >= MAX_BACKGROUND_REFRESH_COOLDOWN_ENTRIES
  ) {
    for (const [entryKey, until] of backgroundRefreshFailedUntil) {
      if (until <= now) {
        backgroundRefreshFailedUntil.delete(entryKey);
      }
    }
    while (
      backgroundRefreshFailedUntil.size >=
      MAX_BACKGROUND_REFRESH_COOLDOWN_ENTRIES
    ) {
      const oldestKey = backgroundRefreshFailedUntil.keys().next().value;
      if (oldestKey === undefined) break;
      backgroundRefreshFailedUntil.delete(oldestKey);
    }
  }
  backgroundRefreshFailedUntil.set(field, now + BACKGROUND_REFRESH_COOLDOWN_MS);
}

export async function fetchSourceVideoListMeta(
  source: ApiSite,
  typeId: string,
  page: number,
  options?: SourceFetchOptions,
): Promise<SourceVideoListMetaResult> {
  const field = `${source.key}|${typeId}|${page}`;
  const loader = () => loadVideoListFromUpstream(source, typeId, page);
  const cached = options?.forceRefresh
    ? null
    : await readCachedList(field, source.api);
  if (managed() && !(await canCompute()) && cached) return cached;
  if (!cached) return refreshList(field, loader, source.api);

  const now = Date.now();
  if (
    now >= cached.freshUntil &&
    now >= (backgroundRefreshFailedUntil.get(field) ?? 0)
  ) {
    const cooldown = () => {
      markBackgroundRefreshCooldown(field);
    };
    retainBackgroundTask(
      refreshList(field, loader, source.api).then(({ result }) => {
        if (!result.items.length) cooldown();
      }, cooldown),
    );
  }
  return cached;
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

function uniqueSourceTargets(targets: SourceWarmTarget[]) {
  const sources = new Map<string, SourceWarmTarget>();
  for (const target of targets) {
    const { key, api } = target.source;
    if (api?.trim() && !sources.has(key)) sources.set(key, target);
  }
  return sources;
}

const inflightProbes = new Map<string, Promise<ProbeResult>>();

type ProbeResult = {
  record: CachedSourceCategoryRecord;
  written: boolean;
  listWriteFailed: boolean;
};

function probeCategory(
  source: ApiSite,
  prev?: CachedSourceCategoryRecord | null,
) {
  return dedupeInFlight(
    inflightProbes,
    JSON.stringify([source.key, source.api]),
    async () => {
      const { categories, listWriteFailed } =
        await verifySourceCategoriesFromUpstream(source);
      if (managed() && !categories.length && prev?.categories.length) {
        return { record: prev, written: false, listWriteFailed };
      }
      const now = Date.now();
      const failures = categories.length
        ? 0
        : (prev?.consecutiveFailures ?? 0) + 1;
      const skipProbeUntil =
        failures >= CATEGORY_PROBE_MAX_CONSECUTIVE_FAILURES
          ? now + CATEGORY_PROBE_COOLDOWN_MS
          : 0;
      const limits = managed() ? await cacheSeconds('categories') : null;
      const envelope: CategoryCacheEnvelope = {
        ...(limits ? { written: now, fingerprint: digest(source.api) } : {}),
        data: categories,
        freshUntil:
          skipProbeUntil ||
          now + (limits ? limits.ttl * 1000 : CATEGORIES_SOFT_FRESH_MS),
        ...(failures ? { consecutiveFailures: failures } : {}),
        ...(skipProbeUntil ? { skipProbeUntil } : {}),
      };
      const record = {
        categories,
        freshUntil: envelope.freshUntil,
        consecutiveFailures: failures,
        skipProbeUntil,
      };
      try {
        await db.setCacheHashField(
          CATEGORIES_HASH_KEY,
          source.key,
          envelope,
          Math.max(CATEGORIES_KEY_TTL_SECONDS, limits?.retention ?? 0),
        );
        return { record, written: true, listWriteFailed };
      } catch {
        return { record, written: false, listWriteFailed };
      }
    },
  );
}

// 授权后的浏览入口局部补齐，不能用用户可见源集合执行全站孤儿清理。
export async function getBrowsableCategories(sites: ApiSite[]) {
  if (managed() && !(await canCompute())) {
    const published =
      await readPublished<Record<string, CategoryCacheEnvelope>>('categories');
    const result = new Map<string, CachedSourceCategoryRecord>();
    const ttl = (await policy()).ttl.categories;
    for (const site of sites) {
      const raw = published?.[site.key];
      if (raw?.fingerprint !== digest(site.api)) continue;
      const record = parseCategoryRecord(raw);
      if (record)
        result.set(site.key, {
          ...record,
          freshUntil: (raw.written ?? 0) + ttl * 1000,
        });
    }
    return result;
  }
  const records = await readAllCachedSourceCategories();
  const now = Date.now();
  const missing = sites.filter((site) => {
    if (!site.api?.trim()) return false;
    const previous = records.get(site.key);
    // 允许已过期的负缓存按需重试，同时尊重死源冷却期。
    return (
      !previous ||
      (!previous.categories.length &&
        previous.freshUntil <= now &&
        previous.skipProbeUntil <= now)
    );
  });
  if (!missing.length) return records;
  const generation = allCategoriesGeneration;
  const pending = runWithConcurrency(
    missing,
    CATEGORY_PROBE_CONCURRENCY,
    async (source) => {
      const { record } = await probeCategory(source, records.get(source.key));
      records.set(source.key, record);
      if (generation === allCategoriesGeneration) {
        cachedAllCategories?.set(source.key, record);
      }
    },
  );
  // 冷启动最多等待 4 秒，剩余工作由 Next.js 托管，慢源不阻塞已有结果。
  retainBackgroundTask(pending);
  if (!sites.some((site) => records.get(site.key)?.categories.length)) {
    await withAbortableTimeout(() => pending, 4000).catch(() => undefined);
  }
  return new Map(records);
}

/** 全量核验，按源统计有效、无效、冷却与写入失败数量。 */
export async function probeSourceCapabilities(
  targets: SourceWarmTarget[],
  options?: ProbeCapabilitiesOptions,
) {
  if (managed() && !(await canCompute()))
    throw new Error('禁止在此节点批量探测');
  const sources = uniqueSourceTargets(targets);
  const existingRaw = await db.getCacheHash(CATEGORIES_HASH_KEY, true);
  const limits = managed() ? (await policy()).ttl : null;
  const summary = {
    total: sources.size,
    valid: 0,
    invalid: 0,
    skipped: 0,
    written: 0,
    writeFailed: 0,
    listWriteFailed: 0,
  };
  await runWithConcurrency(
    Array.from(sources.values()),
    CATEGORY_PROBE_CONCURRENCY,
    async ({ source }) => {
      const raw = existingRaw[source.key];
      const prev =
        !limits || raw?.fingerprint === digest(source.api)
          ? parseCategoryRecord(raw)
          : null;
      if (
        limits &&
        !options?.ignoreCooldown &&
        prev?.categories.length &&
        raw.written + limits.categories * 1000 > Date.now()
      ) {
        const first = prev.categories[0];
        const cached = await readCachedList(
          [source.key, first.type_id, 1].join('|'),
          source.api,
        );
        if (!cached || cached.freshUntil <= Date.now()) {
          const list = await fetchSourceVideoListMeta(
            source,
            String(first.type_id),
            1,
            { forceRefresh: true },
          ).catch(() => null);
          if (!list?.result.items.length || !list.freshUntil)
            summary.listWriteFailed++;
        }
        summary.skipped++;
        return;
      }
      if (
        !options?.ignoreCooldown &&
        prev &&
        prev.skipProbeUntil > Date.now()
      ) {
        summary.skipped++;
        return;
      }
      const { record, written, listWriteFailed } = await probeCategory(
        source,
        prev,
      );
      if (listWriteFailed) summary.listWriteFailed++;
      if (record.categories.length) summary.valid++;
      else summary.invalid++;
      if (written) summary.written++;
      else summary.writeFailed++;
    },
  );
  if (!summary.writeFailed && !summary.listWriteFailed)
    await cleanupSourceBrowserStores(sources, Object.keys(existingRaw));
  allCategoriesGeneration += 1;
  allCategoriesInflight = null;
  // 下一次读立即回库；回库失败时仍可使用最近一次成功的分类。
  cachedAllCategoriesLoadedAt = 0;
  return summary;
}

/**
 * 存储清理：孤儿源 field、过期列表 field、旧版零散 string key（含旧版 tvbox 分类 key）
 */
async function cleanupSourceBrowserStores(
  sources: ReadonlyMap<string, SourceWarmTarget>,
  categoryFields: string[],
): Promise<void> {
  // 核验只写当前源，复用核验前的分类快照即可找到孤儿字段。
  for (const field of categoryFields) {
    if (!sources.has(field)) {
      await db
        .deleteCacheHashField(CATEGORIES_HASH_KEY, field)
        .catch(() => undefined);
    }
  }

  // 旧版前缀为连字符，当前 Hash 使用冒号。
  await Promise.allSettled([
    db.pruneListCache(
      LISTS_HASH_KEY,
      Array.from(sources.keys()),
      Date.now() - LIST_FIELD_MAX_STALE_MS,
    ),
    db.clearCacheByPrefix('source-browser-'),
    db.clearCacheByPrefix('tvbox:cats:'),
  ]);
}

/**
 * 预热片源默认分类首屏列表（供定时 cron 在能力核验之后调用）。
 * 分类严格读取定时任务已生成的缓存，不再重复回源拉取分类。
 */
export async function warmSourceBrowserSources(
  targets: SourceWarmTarget[],
): Promise<void> {
  if (managed() && !(await canCompute())) return;
  const uniqueTargets = Array.from(uniqueSourceTargets(targets).values());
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
