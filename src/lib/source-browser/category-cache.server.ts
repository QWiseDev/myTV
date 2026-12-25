import { readPublished } from '@/lib/cache-pool.server';
import type { ApiSite } from '@/lib/config';
import { db } from '@/lib/db';
import { canCompute, digest, managed, policy } from '@/lib/deployment.server';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import { retainBackgroundTask } from '@/lib/request-scope';

import {
  ALL_CATEGORIES_MEM_STALE_MS,
  ALL_CATEGORIES_MEM_TTL_MS,
  type CachedSourceCategoryRecord,
  CATEGORIES_HASH_KEY,
  type CategoryCacheEnvelope,
  DB_READ_TIMEOUT_MS,
  EMPTY_CATEGORY_RECORD,
  parseCategoryRecord,
} from './types';

let cachedAllCategories: Map<string, CachedSourceCategoryRecord> | null = null;
let cachedAllCategoriesLoadedAt = 0;
let allCategoriesInflight: Promise<
  Map<string, CachedSourceCategoryRecord>
> | null = null;
let allCategoriesGeneration = 0;

export function clearCategoryMemoryCache(): void {
  allCategoriesGeneration += 1;
  cachedAllCategories = null;
  cachedAllCategoriesLoadedAt = 0;
  allCategoriesInflight = null;
}

export function getAllCategoriesGeneration(): number {
  return allCategoriesGeneration;
}

export function updateCachedAllCategoriesEntry(
  generation: number,
  sourceKey: string,
  record: CachedSourceCategoryRecord,
): void {
  if (generation === allCategoriesGeneration) {
    cachedAllCategories?.set(sourceKey, record);
  }
}

export function invalidateAllCategoriesCache(): void {
  allCategoriesGeneration += 1;
  allCategoriesInflight = null;
  // 下一次读立即回库；回库失败时仍可使用最近一次成功的分类
  cachedAllCategoriesLoadedAt = 0;
}

export async function readPublishedBrowsableCategories(
  sites: ApiSite[],
): Promise<Map<string, CachedSourceCategoryRecord>> {
  const published =
    await readPublished<Record<string, CategoryCacheEnvelope>>('categories');
  const result = new Map<string, CachedSourceCategoryRecord>();
  const ttl = (await policy()).ttl.categories;
  for (const site of sites) {
    const raw = published?.[site.key];
    if (raw?.fingerprint !== digest(site.api)) continue;
    const record = parseCategoryRecord(raw);
    if (record) {
      result.set(site.key, {
        ...record,
        freshUntil: (raw.written ?? 0) + ttl * 1000,
      });
    }
  }
  return result;
}

/**
 * 仅读取已有的分类缓存（单源 HGET，绝不回源）。
 * 未命中或读取超时返回空数组。
 */
export async function readCachedSourceCategories(
  source: Pick<ApiSite, 'key' | 'api'>,
): Promise<CachedSourceCategoryRecord> {
  try {
    if (managed() && !(await canCompute())) {
      return (
        (await readPublishedBrowsableCategories([source as ApiSite])).get(
          source.key,
        ) ?? { ...EMPTY_CATEGORY_RECORD }
      );
    }
    const raw = await withAbortableTimeout(
      () => db.getCacheHashField(CATEGORIES_HASH_KEY, source.key),
      DB_READ_TIMEOUT_MS,
    );
    if (managed() && raw?.fingerprint !== digest(source.api)) {
      return { ...EMPTY_CATEGORY_RECORD };
    }
    if (managed() && typeof raw?.written === 'number') {
      raw.freshUntil = raw.written + (await policy()).ttl.categories * 1000;
    }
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
