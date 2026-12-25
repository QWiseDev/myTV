import { API_CONFIG, ApiSite, getConfig } from '@/lib/config';
import { generateSearchVariants } from '@/lib/media/search-variants';
import {
  getCachedSearchPage,
  runSearchPageSingleFlight,
  setCachedSearchPage,
} from '@/lib/search-cache';
import { sanitizeUpstreamSearchPage } from '@/lib/search-match';
import {
  finishSiteHealthProbe,
  HALF_OPEN_PROBE_TIMEOUT_MS,
  markSiteSearchFailure,
  markSiteSearchSuccess,
} from '@/lib/site-health';
import { SearchResult } from '@/lib/types';

import { db } from './db';
import { cacheSeconds, digest, managed } from './deployment.server';
import {
  type ApiSearchItem,
  calculateRelevanceScore,
  mapApiItemToSearchResult,
} from './downstream/play-url-parser';
import { limitedSearch } from './downstream/search-limiter';

export { getDetailFromApi } from './downstream/detail';

interface UpstreamSearchResponse {
  list?: Array<ApiSearchItem | null | undefined>;
  pagecount?: number | string;
}

function isAbortLikeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: string; code?: number; message?: string };
  return (
    candidate.name === 'AbortError' ||
    candidate.code === 20 ||
    Boolean(candidate.message?.includes('aborted'))
  );
}

async function searchWithCache(
  apiSite: ApiSite,
  query: string,
  page: number,
  url: string,
  timeoutMs: number,
  fast: boolean,
  signal?: AbortSignal,
): Promise<{ results: SearchResult[]; pageCount?: number }> {
  if (signal?.aborted) throw signal.reason;
  const isManaged = managed();
  const writeLocalCache = (
    status: 'ok' | 'empty' | 'timeout' | 'forbidden',
    data: SearchResult[],
    pageCount?: number,
  ) => {
    if (!isManaged) {
      setCachedSearchPage(apiSite.key, query, page, status, data, pageCount);
    }
  };
  const cached = isManaged
    ? null
    : getCachedSearchPage(apiSite.key, query, page);
  if (cached) {
    if (cached.status === 'ok') {
      return { results: cached.data, pageCount: cached.pageCount };
    }
    return { results: [] };
  }

  const flightQuery = fast ? `fast:${query}` : `normal:${query}`;
  const cacheKey = `search-${digest(JSON.stringify([apiSite.key, apiSite.api, query, page]))}`;
  const fetchPage = async (sharedSignal: AbortSignal) => {
    const limits = managed() ? await cacheSeconds('search') : null;
    if (limits?.ttl) {
      const entry = (await db.getCache(cacheKey)) as {
        results?: SearchResult[];
        pageCount?: number;
        written: number;
      } | null;
      if (
        entry?.results?.length &&
        Date.now() - entry.written < limits.ttl * 1000
      ) {
        return {
          results: entry.results,
          pageCount: entry.pageCount,
        };
      }
    }
    sharedSignal.throwIfAborted();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const abort = () => controller.abort();
    sharedSignal.addEventListener('abort', abort, { once: true });
    const startedAt = Date.now();

    try {
      const response = await fetch(url, {
        headers: API_CONFIG.search.headers,
        signal: controller.signal,
      });

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 401 || response.status === 403) {
          if (response.status === 403) {
            writeLocalCache('forbidden', []);
          }
          markSiteSearchFailure(apiSite.key, 'forbidden');
        } else if (response.status >= 500) {
          markSiteSearchFailure(apiSite.key, 'server_error');
        }
        return { results: [] };
      }

      const data = (await response.json()) as UpstreamSearchResponse | null;
      markSiteSearchSuccess(apiSite.key, Date.now() - startedAt);
      if (
        !data ||
        !data.list ||
        !Array.isArray(data.list) ||
        data.list.length === 0
      ) {
        writeLocalCache('empty', []);
        return { results: [] };
      }

      const allResults = data.list
        .filter((item): item is ApiSearchItem =>
          Boolean(
            item &&
            item.vod_id !== undefined &&
            item.vod_id !== null &&
            typeof item.vod_name === 'string' &&
            item.vod_name.trim().length > 0,
          ),
        )
        .map((item) => mapApiItemToSearchResult(item, apiSite));

      const playableResults = allResults.filter(
        (result) => result.episodes.length > 0,
      );

      if (playableResults.length === 0) {
        writeLocalCache('empty', []);
        return { results: [] };
      }

      const rawPageCount = page === 1 ? Number(data.pagecount) || 1 : 1;
      const sanitized = sanitizeUpstreamSearchPage(
        playableResults,
        rawPageCount,
        query,
      );
      if (sanitized.results.length === 0) {
        writeLocalCache('empty', []);
        return { results: [] };
      }

      const pageCount = page === 1 ? sanitized.effectivePageCount : undefined;
      if (limits?.ttl) {
        await db
          .setCache(
            cacheKey,
            { results: sanitized.results, pageCount, written: Date.now() },
            limits.retention,
          )
          .catch(() => undefined);
      }
      if (!limits) {
        writeLocalCache('ok', sanitized.results, pageCount);
      }
      return { results: sanitized.results, pageCount };
    } catch (error: unknown) {
      if (sharedSignal.aborted) throw error;
      const aborted = isAbortLikeError(error);
      if (aborted && fast) return { results: [] };
      if (aborted) {
        writeLocalCache('timeout', []);
        markSiteSearchFailure(apiSite.key, 'timeout');
      } else {
        markSiteSearchFailure(apiSite.key, 'network_error');
      }
      return { results: [] };
    } finally {
      clearTimeout(timeoutId);
      sharedSignal.removeEventListener('abort', abort);
    }
  };
  return runSearchPageSingleFlight(
    apiSite.key,
    managed() ? cacheKey + flightQuery : flightQuery,
    page,
    managed() ? (shared) => limitedSearch(shared, fetchPage) : fetchPage,
    signal,
  );
}

/**
 * 半开状态的轻量后台探活（4s 短超时，不阻塞当前用户搜索）。
 * 成功则立即恢复该源为 closed；失败则升级退避时长并释放单飞探活锁。
 */
export async function probeSiteSearchHealth(
  apiSite: ApiSite,
  timeoutMs = HALF_OPEN_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  const probeUrl = apiSite.api + API_CONFIG.search.path;

  try {
    const response = await fetch(probeUrl, {
      headers: API_CONFIG.search.headers,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 401 || response.status === 403) {
        markSiteSearchFailure(apiSite.key, 'forbidden');
      } else if (response.status >= 500) {
        markSiteSearchFailure(apiSite.key, 'server_error');
      } else {
        markSiteSearchFailure(apiSite.key, 'network_error');
      }
      return false;
    }

    const data: unknown = await response.json();
    if (!data || typeof data !== 'object') {
      markSiteSearchFailure(apiSite.key, 'network_error');
      return false;
    }

    markSiteSearchSuccess(apiSite.key, Date.now() - startedAt);
    return true;
  } catch (error: unknown) {
    clearTimeout(timeoutId);
    markSiteSearchFailure(
      apiSite.key,
      isAbortLikeError(error) ? 'timeout' : 'network_error',
    );
    return false;
  } finally {
    finishSiteHealthProbe(apiSite.key);
  }
}

export async function searchFromApi(
  apiSite: ApiSite,
  query: string,
  options?: {
    timeoutMs?: number;
    maxPages?: number;
    signal?: AbortSignal;
    skipVariants?: boolean;
    fast?: boolean;
  },
): Promise<SearchResult[]> {
  const requestTimeoutMs = options?.timeoutMs ?? 8000;
  const maxPagesCap =
    typeof options?.maxPages === 'number' && options.maxPages >= 1
      ? Math.floor(options.maxPages)
      : undefined;
  const fast = options?.fast === true;
  const skipVariants = options?.skipVariants === true;
  try {
    const apiBaseUrl = apiSite.api;
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      return [];
    }

    const searchVariants = generateSearchVariants(trimmedQuery);
    const primaryVariant = searchVariants[0] || trimmedQuery;
    const primaryUrl =
      apiBaseUrl + API_CONFIG.search.path + encodeURIComponent(primaryVariant);
    const primaryPage = await searchWithCache(
      apiSite,
      primaryVariant,
      1,
      primaryUrl,
      requestTimeoutMs,
      fast,
      options?.signal,
    );

    let results: SearchResult[] = [];
    let effectiveQuery = primaryVariant;
    let pageCountFromFirst = primaryPage.pageCount || 1;

    if (primaryPage.results.length > 0) {
      results = primaryPage.results.slice();
    } else if (!skipVariants && searchVariants.length > 1) {
      const fallbackVariants = searchVariants.slice(1);
      const allVariantResults: Array<{
        variant: string;
        results: SearchResult[];
        pageCount: number;
        relevanceScore: number;
      }> = [];

      const VARIANT_BATCH_SIZE = 3;
      for (let i = 0; i < fallbackVariants.length; i += VARIANT_BATCH_SIZE) {
        const batch = fallbackVariants.slice(i, i + VARIANT_BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map(async (variant) => {
            const apiUrl =
              apiBaseUrl + API_CONFIG.search.path + encodeURIComponent(variant);
            try {
              const firstPageResult = await searchWithCache(
                apiSite,
                variant,
                1,
                apiUrl,
                requestTimeoutMs,
                fast,
                options?.signal,
              );

              if (firstPageResult.results.length > 0) {
                return {
                  variant,
                  results: firstPageResult.results,
                  pageCount: firstPageResult.pageCount || 1,
                  relevanceScore: calculateRelevanceScore(
                    trimmedQuery,
                    variant,
                    firstPageResult.results,
                  ),
                };
              }
            } catch {
              if (options?.signal?.aborted) throw options.signal.reason;
              /* 忽略错误 */
            }
            return null;
          }),
        );
        for (const item of batchResults) {
          if (item) allVariantResults.push(item);
        }
        if (allVariantResults.length > 0) {
          break;
        }
      }

      if (allVariantResults.length === 0) {
        return [];
      }

      const bestResult = allVariantResults.reduce((best, current) =>
        current.relevanceScore > best.relevanceScore ? current : best,
      );

      results = bestResult.results.slice();
      effectiveQuery = bestResult.variant;
      pageCountFromFirst = bestResult.pageCount;
    } else {
      return [];
    }

    if (results.length === 0) {
      return [];
    }

    if (pageCountFromFirst > 1 && maxPagesCap !== 1) {
      const config = await getConfig();
      const configuredMaxPages = Math.max(
        1,
        Number(config?.SiteConfig?.SearchDownstreamMaxPage) || 1,
      );
      const maxSearchPages =
        typeof maxPagesCap === 'number'
          ? Math.min(configuredMaxPages, maxPagesCap)
          : configuredMaxPages;
      const pagesToFetch = Math.min(pageCountFromFirst - 1, maxSearchPages - 1);

      if (pagesToFetch > 0) {
        const additionalPagePromises = Array.from(
          { length: pagesToFetch },
          (_, idx) => {
            const page = idx + 2;
            const pageUrl =
              apiBaseUrl +
              API_CONFIG.search.pagePath
                .replace('{query}', encodeURIComponent(effectiveQuery))
                .replace('{page}', page.toString());

            return searchWithCache(
              apiSite,
              effectiveQuery,
              page,
              pageUrl,
              requestTimeoutMs,
              fast,
              options?.signal,
            ).then((pageResult) => pageResult.results);
          },
        );

        const additionalResults = await Promise.all(additionalPagePromises);
        additionalResults.forEach((pageResults) => {
          if (pageResults.length > 0) {
            results.push(...pageResults);
          }
        });
      }
    }

    return results;
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    return [];
  }
}
