import { runWithConcurrency } from '@/lib/concurrency';
import { type ApiSite } from '@/lib/config';
import { db } from '@/lib/db';
import { dedupeInFlight } from '@/lib/dedupe-in-flight';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import { retainBackgroundTask } from '@/lib/request-scope';
import { pickDefaultSourceCategory } from '@/lib/source-browser-shared';
import {
  SourceUpstreamError,
  verifySourceCategoriesFromUpstream,
} from '@/lib/source-browser-upstream.server';

import {
  cacheSeconds,
  canCompute,
  digest,
  managed,
  policy,
} from './deployment.server';
import {
  clearCategoryMemoryCache,
  getAllCategoriesGeneration,
  invalidateAllCategoriesCache,
  readAllCachedSourceCategories,
  readCachedSourceCategories,
  readPublishedBrowsableCategories,
  updateCachedAllCategoriesEntry,
} from './source-browser/category-cache.server';
import {
  clearListMemoryCache,
  fetchSourceVideoList,
  fetchSourceVideoListMeta,
  readCachedList,
} from './source-browser/list-cache.server';
import {
  type CachedSourceCategoryRecord,
  CATEGORIES_HASH_KEY,
  CATEGORIES_KEY_TTL_SECONDS,
  CATEGORIES_SOFT_FRESH_MS,
  CATEGORY_PROBE_CONCURRENCY,
  CATEGORY_PROBE_COOLDOWN_MS,
  CATEGORY_PROBE_MAX_CONSECUTIVE_FAILURES,
  type CategoryCacheEnvelope,
  LIST_FIELD_MAX_STALE_MS,
  LISTS_HASH_KEY,
  parseCategoryRecord,
  type ProbeCapabilitiesOptions,
  type SourceCategoryProbeResult,
  type SourceFetchOptions,
  type SourceVideoListMetaResult,
  type SourceWarmTarget,
  uniqueSourceTargets,
} from './source-browser/types';

export type {
  SourceCategoryItem,
  SourceVideoItem,
  SourceVideoListResult,
} from '@/lib/source-browser-shared';
export type {
  CachedSourceCategoryRecord,
  ProbeCapabilitiesOptions,
  SourceCategoryProbeResult,
  SourceFetchOptions,
  SourceVideoListMetaResult,
  SourceWarmTarget,
};
export {
  CATEGORIES_SOFT_FRESH_MS,
  CATEGORY_PROBE_COOLDOWN_MS,
  CATEGORY_PROBE_MAX_CONSECUTIVE_FAILURES,
  fetchSourceVideoList,
  fetchSourceVideoListMeta,
  readAllCachedSourceCategories,
  readCachedSourceCategories,
  SourceUpstreamError,
};

type ProbeResult = {
  record: CachedSourceCategoryRecord;
  written: boolean;
  listWriteFailed: boolean;
};

const inflightProbes = new Map<string, Promise<ProbeResult>>();

/** 清理进程内运行态（并发合并/冷却表/分类短缓存，供单元测试使用；缓存本体在 Redis） */
export function clearSourceBrowserMemoryCache(): void {
  inflightProbes.clear();
  clearListMemoryCache();
  clearCategoryMemoryCache();
}

function probeCategory(
  source: ApiSite,
  prev?: CachedSourceCategoryRecord | null,
) {
  return dedupeInFlight(
    inflightProbes,
    JSON.stringify([source.key, source.api]),
    async () => {
      const { categories, listWriteFailed } =
        await verifySourceCategoriesFromUpstream(source, (target, typeId) =>
          fetchSourceVideoListMeta(target, typeId, 1, { forceRefresh: true }),
        );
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
    return readPublishedBrowsableCategories(sites);
  }
  const records = await readAllCachedSourceCategories();
  const now = Date.now();
  const missing = sites.filter((site) => {
    if (!site.api?.trim()) return false;
    const previous = records.get(site.key);
    return (
      !previous ||
      (!previous.categories.length &&
        previous.freshUntil <= now &&
        previous.skipProbeUntil <= now)
    );
  });
  if (!missing.length) return records;
  const generation = getAllCategoriesGeneration();
  const pending = runWithConcurrency(
    missing,
    CATEGORY_PROBE_CONCURRENCY,
    async (source) => {
      const { record } = await probeCategory(source, records.get(source.key));
      records.set(source.key, record);
      updateCachedAllCategoriesEntry(generation, source.key, record);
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
  if (managed() && !(await canCompute())) {
    throw new Error('禁止在此节点批量探测');
  }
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
        typeof raw?.written === 'number' &&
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
          if (!list?.result.items.length || !list.freshUntil) {
            summary.listWriteFailed++;
          }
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
  if (!summary.writeFailed && !summary.listWriteFailed) {
    await cleanupSourceBrowserStores(sources, Object.keys(existingRaw));
  }
  invalidateAllCategoriesCache();
  return summary;
}

/**
 * 存储清理：孤儿源 field、过期列表 field、旧版零散 string key（含旧版 tvbox 分类 key）
 */
async function cleanupSourceBrowserStores(
  sources: ReadonlyMap<string, SourceWarmTarget>,
  categoryFields: string[],
): Promise<void> {
  for (const field of categoryFields) {
    if (!sources.has(field)) {
      await db
        .deleteCacheHashField(CATEGORIES_HASH_KEY, field)
        .catch(() => undefined);
    }
  }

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
 */
export async function warmSourceBrowserSources(
  targets: SourceWarmTarget[],
): Promise<void> {
  if (managed() && !(await canCompute())) return;
  const uniqueTargets = Array.from(uniqueSourceTargets(targets).values());
  if (uniqueTargets.length === 0) return;

  const cachedCategoriesMap = await readAllCachedSourceCategories();

  await runWithConcurrency(
    uniqueTargets,
    6,
    async ({ source, isAdult, maxWarmCategories = 1 }) => {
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
          await fetchSourceVideoList(source, String(category.type_id), 1);
        } catch {
          // 单分类预热失败不阻塞同源其余分类预热
        }
      }
    },
  );
}
