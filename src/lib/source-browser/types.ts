import type { ApiSite } from '@/lib/config';
import type {
  SourceCategoryItem,
  SourceVideoListResult,
} from '@/lib/source-browser-shared';

export const CATEGORIES_HASH_KEY = 'source-browser:categories';
export const LISTS_HASH_KEY = 'source-browser:lists';

/** 浏览器缓存期限和无效分类首次重试间隔 */
export const CATEGORIES_SOFT_FRESH_MS = 60 * 60_000;
/** 分类 hash 整 key TTL（48 小时，安全覆盖 24h 失败冷却窗口及每日 cron 场景） */
export const CATEGORIES_KEY_TTL_SECONDS = 48 * 60 * 60;
/** 连续无效分类达到该次数后进入 1 天免探测冷却 */
export const CATEGORY_PROBE_MAX_CONSECUTIVE_FAILURES = 3;
/** 连续失败后的免探测冷却时长（1 天） */
export const CATEGORY_PROBE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/** 定时全量核验时的上游并发上限，避免瞬间打满出口连接造成健康源误超时 */
export const CATEGORY_PROBE_CONCURRENCY = 6;

export const LIST_SOFT_FRESH_MS = 5 * 60_000;
export const LIST_KEY_TTL_SECONDS = 6 * 60 * 60;
export const LIST_FIELD_MAX_STALE_MS = 6 * 60 * 60 * 1000;

export const DB_READ_TIMEOUT_MS = 2500;
export const BACKGROUND_REFRESH_COOLDOWN_MS = 30_000;

export const ALL_CATEGORIES_MEM_TTL_MS = 60 * 1000;
export const ALL_CATEGORIES_MEM_STALE_MS = 10 * 60 * 1000;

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

export interface CacheEnvelope<T> {
  fingerprint?: string;
  written?: number;
  data: T;
  freshUntil: number;
}

export interface CategoryCacheEnvelope extends CacheEnvelope<
  SourceCategoryItem[]
> {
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

export interface SourceVideoListMetaResult {
  result: SourceVideoListResult;
  /** 服务端缓存下次软刷新时间，用于派生浏览器 Cache-Control */
  freshUntil: number;
}

export const EMPTY_CATEGORY_RECORD: CachedSourceCategoryRecord = {
  categories: [],
  freshUntil: 0,
  consecutiveFailures: 0,
  skipProbeUntil: 0,
};

export function parseCategoryRecord(
  raw: unknown,
): CachedSourceCategoryRecord | null {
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

export function uniqueSourceTargets(targets: SourceWarmTarget[]) {
  const sources = new Map<string, SourceWarmTarget>();
  for (const target of targets) {
    const { key, api } = target.source;
    if (api?.trim() && !sources.has(key)) sources.set(key, target);
  }
  return sources;
}
