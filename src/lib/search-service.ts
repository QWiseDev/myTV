import { NextRequest, NextResponse } from 'next/server';

import type { AdminConfig } from '@/lib/admin.types';
import { requireUser } from '@/lib/auth';
import {
  type ApiSite,
  BUILT_IN_ADULT_SOURCES,
  getAdultApiSites,
  getAvailableApiSites,
} from '@/lib/config';
import { probeSiteSearchHealth, searchFromApi } from '@/lib/downstream';
import {
  checkGuestRateLimit,
  getGuestSources,
  requireGuestAccessOrResponse,
} from '@/lib/guest-source';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import {
  filterExactSourceMatches,
  type StrictSourceMatchContext,
} from '@/lib/search-match';
import {
  collectSearchResultsWithSoftDeadline,
  type SoftDeadlineOptions,
} from '@/lib/search-soft-deadline';
import {
  finishSiteHealthProbe,
  getSiteHealthState,
  getSiteSearchTimeoutMs,
  isSearchTimeoutError,
  markSiteSearchFailure,
  SEARCH_SITE_TIMEOUT_MS,
  shouldSkipSiteSearch,
  type SiteHealthBrief,
} from '@/lib/site-health';
import {
  type CachedSourceCategoryRecord,
  readAllCachedSourceCategories,
} from '@/lib/source-browser.server';
import type { SearchResult } from '@/lib/types';
import { ensureUserAccessOrResponse } from '@/lib/user-access';
import { yellowWords } from '@/lib/yellow';

import { canCompute, managed } from './deployment.server';

export const MAX_SEARCH_QUERY_LENGTH = 100;
const DEFAULT_DOWNSTREAM_TIMEOUT_MS = 8_000;

/** 固定高口碑优先源（与播放页 PREFERRED_SOURCE_KEYS 口径对齐） */
const PREFERRED_SEARCH_SOURCE_KEYS = new Set(['dyttzyapi.com']);
const PREFERRED_SEARCH_SOURCE_NAMES = ['电影天堂'];

/** 搜索源打分权重：定时核验通过的优质分类源获得显著加权 */
const SEARCH_SITE_SCORE_WEIGHTS = {
  VERIFIED_CATEGORY_BONUS: 50,
  INVALID_CATEGORY_PENALTY: -20,
  COOLDOWN_CATEGORY_PENALTY: -40,
  PREFERRED_SOURCE_BONUS: 15,
  FAST_LATENCY_BONUS: 20,
  GOOD_LATENCY_BONUS: 10,
  SLOW_LATENCY_PENALTY: -15,
  CONSECUTIVE_FAILURE_PENALTY: -10,
  BENCHED_PENALTY: -100,
} as const;

type SearchAuthResult =
  | { username: string; timestamp?: number }
  /** 访客（未登录）：已通过访客限速，源范围由 resolveSearchSites 限定为访客源集合 */
  | { username: null }
  | { response: NextResponse };

/** 规范化并限长搜索词：去首尾空白并截断异常超长输入 */
export function normalizeSearchQuery(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.length > MAX_SEARCH_QUERY_LENGTH
    ? trimmed.slice(0, MAX_SEARCH_QUERY_LENGTH)
    : trimmed;
}

/**
 * 统一搜索接口鉴权（合并 requireUser 与账号封禁/吊销校验）：
 * 未登录访客经访客访问守卫（管理页可关闭）与访客限速后放行（username=null），源范围限定为访客源集合。
 */
export async function authenticateSearchRequest(
  request: NextRequest,
): Promise<SearchAuthResult> {
  const auth = await requireUser(request);
  if (!auth.authInfo) {
    const guestDenied = await requireGuestAccessOrResponse(null);
    if (guestDenied) return { response: guestDenied };
    const rateLimited = await checkGuestRateLimit(request, 'search');
    if (rateLimited) return { response: rateLimited };
    return { username: null };
  }
  const guardResult = await ensureUserAccessOrResponse(
    auth.authInfo.username,
    auth.authInfo.timestamp,
  );
  if ('response' in guardResult) {
    return { response: guardResult.response };
  }
  return {
    username: auth.authInfo.username,
    timestamp: auth.authInfo.timestamp,
  };
}

/** 统一黄词过滤与成人源打标 */
export function filterSearchResults(
  results: SearchResult[],
  options: {
    isAdultSearch?: boolean;
    disableYellowFilter?: boolean;
  } = {},
): SearchResult[] {
  const { isAdultSearch = false, disableYellowFilter = false } = options;
  let filtered = results;
  if (!isAdultSearch && !disableYellowFilter) {
    filtered = filtered.filter((result) => {
      const typeName = result.type_name || '';
      return !yellowWords.some((word: string) => typeName.includes(word));
    });
  }
  if (isAdultSearch) {
    filtered = filtered.map((result) => ({
      ...result,
      adult: true,
    }));
  }
  return filtered;
}

/**
 * 搜索片源综合打分（分数越高越优先参与搜索，聚合结果中也优先排前）：
 * 1. 定时任务分类核验缓存（source-browser:categories，纯读不回源）：
 *    - 有效分类且首分类有内容（优质源）：+50
 *    - 未探测 / 缓存未命中：0（中性）
 *    - 无效分类（无分类 / 首分类无内容）：-20
 *    - 连续 3 次无效进入 1 天免探测冷却：-40
 * 2. 固定高口碑优先源（如电影天堂）：+15
 * 3. 站点实时搜索健康度（site-health）：
 *    - 熔断态（open / half_open）：-100
 *    - 健康态延迟 <= 1000ms +20 / <= 2500ms +10 / >= 4500ms -15
 *    - 近期连续失败未熔断：每次 -10
 */
export function scoreSearchSite(
  site: Pick<ApiSite, 'key' | 'name'>,
  options: {
    categoryRecord?: CachedSourceCategoryRecord;
    health?: SiteHealthBrief;
    now?: number;
  } = {},
): number {
  const now = options.now ?? Date.now();
  let score = 0;

  const categoryRecord = options.categoryRecord;
  if (categoryRecord) {
    if (categoryRecord.categories.length > 0) {
      score += SEARCH_SITE_SCORE_WEIGHTS.VERIFIED_CATEGORY_BONUS;
    } else if (categoryRecord.skipProbeUntil > now) {
      score += SEARCH_SITE_SCORE_WEIGHTS.COOLDOWN_CATEGORY_PENALTY;
    } else {
      score += SEARCH_SITE_SCORE_WEIGHTS.INVALID_CATEGORY_PENALTY;
    }
  }

  const siteName = (site.name || '').toLowerCase();
  if (
    PREFERRED_SEARCH_SOURCE_KEYS.has(site.key) ||
    PREFERRED_SEARCH_SOURCE_NAMES.some((n) =>
      siteName.includes(n.toLowerCase()),
    )
  ) {
    score += SEARCH_SITE_SCORE_WEIGHTS.PREFERRED_SOURCE_BONUS;
  }

  const health =
    options.health ??
    (typeof getSiteHealthState === 'function'
      ? getSiteHealthState(site.key, now)
      : {
          state: 'closed' as const,
          consecutiveFailures: 0,
          ewmaLatencyMs: null,
        });

  if (health.state !== 'closed') {
    score += SEARCH_SITE_SCORE_WEIGHTS.BENCHED_PENALTY;
  } else {
    if (
      typeof health.ewmaLatencyMs === 'number' &&
      Number.isFinite(health.ewmaLatencyMs)
    ) {
      if (health.ewmaLatencyMs <= 1000) {
        score += SEARCH_SITE_SCORE_WEIGHTS.FAST_LATENCY_BONUS;
      } else if (health.ewmaLatencyMs <= 2500) {
        score += SEARCH_SITE_SCORE_WEIGHTS.GOOD_LATENCY_BONUS;
      } else if (health.ewmaLatencyMs >= 4500) {
        score += SEARCH_SITE_SCORE_WEIGHTS.SLOW_LATENCY_PENALTY;
      }
    }
    if (health.consecutiveFailures > 0) {
      score +=
        health.consecutiveFailures *
        SEARCH_SITE_SCORE_WEIGHTS.CONSECUTIVE_FAILURE_PENALTY;
    }
  }

  return score;
}

/**
 * 依据定时任务分类核验缓存与站点实时健康度对候选源做稳定降序排序（纯读缓存，绝不回源）。
 * 优质源（分类核验通过、延迟低、健康）优先发起请求并在聚合结果中居前。
 */
export async function prioritizeSearchSites<
  T extends Pick<ApiSite, 'key' | 'name'>,
>(sites: T[]): Promise<T[]> {
  if (sites.length <= 1) return sites;

  let cachedCategories: Map<string, CachedSourceCategoryRecord>;
  try {
    cachedCategories =
      typeof readAllCachedSourceCategories === 'function'
        ? await readAllCachedSourceCategories()
        : new Map();
  } catch {
    cachedCategories = new Map();
  }

  const now = Date.now();
  return sites
    .map((site, index) => ({
      site,
      index,
      score: scoreSearchSite(site, {
        categoryRecord: cachedCategories.get(site.key),
        now,
      }),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.site);
}

export function getRegularSearchSites(username: string | null) {
  return username ? getAvailableApiSites(username) : getGuestSources();
}

/** 统一解析候选源（区分成人源分组、按需排除 forSource 并按优质源打分排序）：
 * 访客（username 为空）仅允许访客源集合，且不参与成人源搜索 */
export async function resolveSearchSites(params: {
  username: string | null;
  config: AdminConfig;
  group?: string | null;
  forSource?: string | null;
}): Promise<{ isAdultSearch: boolean; apiSites: ApiSite[] }> {
  const { username, config, group, forSource } = params;
  const normalizedForSource = (forSource || '').trim();
  const isAdultSource = Boolean(
    username &&
    normalizedForSource &&
    (config.SourceConfig?.some(
      (s) => s.key === normalizedForSource && s.adult,
    ) ||
      BUILT_IN_ADULT_SOURCES.some((s) => s.key === normalizedForSource)),
  );
  const isAdultSearch =
    Boolean(username) && (group === 'adult' || isAdultSource);

  const candidateSites =
    username && isAdultSearch
      ? await getAdultApiSites(username)
      : await getRegularSearchSites(username);
  const filteredSites = normalizedForSource
    ? candidateSites.filter((site) => site.key !== normalizedForSource)
    : candidateSites;
  const apiSites = await prioritizeSearchSites(filteredSites);

  return { isAdultSearch, apiSites };
}

interface SingleSiteSearchOutcome {
  skipped: boolean;
  results: SearchResult[];
  error?: unknown;
}

interface SiteSearchOptions {
  signal?: AbortSignal;
  maxPages?: number;
  skipVariants?: boolean;
  fast?: boolean;
  requestTimeoutMs?: number;
  outerTimeoutMs?: number;
  throwOnError?: boolean;
}

/**
 * 统一单源搜索执行器：
 * - open：直接跳过；
 * - half_open：当前请求 0 等待跳过，并触发 1 路后台异步探活；
 * - closed：按需对历史慢源收紧超时，外层保留兜底超时并捕获异常。
 */
function startSiteSearch(
  site: ApiSite,
  query: string,
  options: SiteSearchOptions,
): Promise<SingleSiteSearchOutcome> | null {
  const decision = shouldSkipSiteSearch(site.key);
  if (decision.skip) {
    if (decision.shouldBackgroundProbe) {
      if (!managed()) void probeSiteSearchHealth(site);
      else
        void canCompute().then(
          (allowed) => {
            if (allowed) {
              void probeSiteSearchHealth(site);
            } else {
              // 非计算节点不执行后台探活时必须立即释放探活锁，避免 probeInFlight 永久卡死
              finishSiteHealthProbe(site.key);
            }
          },
          () => {
            finishSiteHealthProbe(site.key);
          },
        );
    }
    return null;
  }

  const resolveTimeout = (value: number | undefined, fallback: number) => {
    const base = value && value > 0 ? value : fallback;
    return getSiteSearchTimeoutMs(site.key, base);
  };
  const timeoutMs = resolveTimeout(
    options.requestTimeoutMs,
    DEFAULT_DOWNSTREAM_TIMEOUT_MS,
  );
  return withAbortableTimeout(
    (signal) =>
      searchFromApi(site, query, {
        signal,
        ...(timeoutMs < DEFAULT_DOWNSTREAM_TIMEOUT_MS && { timeoutMs }),
        ...(typeof options.maxPages === 'number' && {
          maxPages: options.maxPages,
        }),
        ...(options.fast && { fast: true }),
        ...(options.skipVariants && { skipVariants: true }),
      }),
    resolveTimeout(options.outerTimeoutMs, SEARCH_SITE_TIMEOUT_MS),
    options.signal,
  ).then(
    (results) => ({ skipped: false, results }),
    (error) => {
      if (!options.signal?.aborted) {
        if (!options.fast && isSearchTimeoutError(error)) {
          markSiteSearchFailure(site.key, 'timeout');
        }
        if (!options.throwOnError) {
          console.warn(
            `搜索失败 ${site.name}:`,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
      if (options.throwOnError) throw error;
      return { skipped: false, results: [], error };
    },
  );
}

export async function executeSingleSiteSearch(
  site: ApiSite,
  query: string,
  options: Pick<SiteSearchOptions, 'signal' | 'throwOnError'> = {},
): Promise<SingleSiteSearchOutcome> {
  return (
    startSiteSearch(site, query, options) ?? { skipped: true, results: [] }
  );
}

/**
 * 聚合搜索（供 /api/search 使用）：
 * 仅将实际发起的非熔断源纳入软截止完成比例，超过软截止且结果充足时立即返回。
 */
export async function runAggregatedSearch(
  apiSites: ApiSite[],
  query: string,
  options: Omit<SiteSearchOptions, 'throwOnError'> & {
    isAdultSearch?: boolean;
    disableYellowFilter?: boolean;
    softDeadline?: SoftDeadlineOptions;
    maxSites?: number;
    exactMatch?: StrictSourceMatchContext;
  } = {},
): Promise<{ results: SearchResult[]; earlyReturned: boolean }> {
  const activeTasks: Array<Promise<SearchResult[]>> = [];
  const maxSites =
    typeof options.maxSites === 'number' && options.maxSites > 0
      ? Math.floor(options.maxSites)
      : Infinity;

  for (const site of apiSites) {
    if (activeTasks.length >= maxSites) {
      break;
    }

    const task = startSiteSearch(site, query, options);
    if (task) activeTasks.push(task.then(({ results }) => results));
  }

  const { results: collectedResults, earlyReturned } =
    await collectSearchResultsWithSoftDeadline(
      activeTasks,
      options.softDeadline,
    );

  let results = filterSearchResults(collectedResults, {
    isAdultSearch: options.isAdultSearch,
    disableYellowFilter: options.disableYellowFilter,
  });

  if (options.exactMatch) {
    results = filterExactSourceMatches(results, options.exactMatch);
  }

  // 按已排好优先级的源次序做稳定排序，确保高分优质源的结果排在前面
  if (results.length > 1 && apiSites.length > 1) {
    const siteOrder = new Map<string, number>();
    apiSites.forEach((site, idx) => {
      if (!siteOrder.has(site.key)) {
        siteOrder.set(site.key, idx);
      }
    });
    results = results
      .map((item, idx) => ({
        item,
        idx,
        rank: siteOrder.get(item.source) ?? Number.MAX_SAFE_INTEGER,
      }))
      .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
      .map((entry) => entry.item);
  }

  return {
    results,
    earlyReturned,
  };
}
