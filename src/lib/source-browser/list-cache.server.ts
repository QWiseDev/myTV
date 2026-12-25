import { readPublished } from '@/lib/cache-pool.server';
import type { ApiSite } from '@/lib/config';
import { db } from '@/lib/db';
import { dedupeInFlight } from '@/lib/dedupe-in-flight';
import {
  cacheSeconds,
  canCompute,
  digest,
  managed,
  policy,
} from '@/lib/deployment.server';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import { retainBackgroundTask } from '@/lib/request-scope';
import type { SourceVideoListResult } from '@/lib/source-browser-shared';
import { loadVideoListFromUpstream } from '@/lib/source-browser-upstream.server';

import {
  BACKGROUND_REFRESH_COOLDOWN_MS,
  type CacheEnvelope,
  DB_READ_TIMEOUT_MS,
  LIST_KEY_TTL_SECONDS,
  LIST_SOFT_FRESH_MS,
  LISTS_HASH_KEY,
  type SourceFetchOptions,
  type SourceVideoListMetaResult,
} from './types';

const MAX_BACKGROUND_REFRESH_COOLDOWN_ENTRIES = 512;

const inflightReads = new Map<
  string,
  Promise<SourceVideoListMetaResult | null>
>();
const inflightRefreshes = new Map<string, Promise<SourceVideoListMetaResult>>();
const backgroundRefreshFailedUntil = new Map<string, number>();

export function clearListMemoryCache(): void {
  inflightReads.clear();
  inflightRefreshes.clear();
  backgroundRefreshFailedUntil.clear();
}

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

export function readCachedList(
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
              `list:${field}`,
            );
        const raw = worker
          ? await withAbortableTimeout(
              () => db.getCacheHashField(LISTS_HASH_KEY, field),
              DB_READ_TIMEOUT_MS,
            )
          : (published ?? (await db.getCacheHashField(LISTS_HASH_KEY, field)));
        if (managed() && raw?.fingerprint !== digest(api)) return null;
        if (!raw || typeof raw !== 'object') return null;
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
        return { result, freshUntil: 0 };
      }
      backgroundRefreshFailedUntil.delete(field);
      return { result, freshUntil };
    },
  );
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
