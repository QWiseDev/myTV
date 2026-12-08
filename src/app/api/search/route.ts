import { NextRequest, NextResponse } from 'next/server';

import { getCacheTime, getConfig } from '@/lib/config';
import { markRequestScoped } from '@/lib/request-scope';
import {
  authenticateSearchRequest,
  normalizeSearchQuery,
  resolveSearchSites,
  runAggregatedSearch,
} from '@/lib/search-service';

/** mode=exact 播放页精确寻源软/硬截止（避免慢源或仅 1~2 源命中时阻塞播放页 20s+） */
const EXACT_MODE_SOFT_DEADLINE_MS = 3_000;
const EXACT_MODE_HARD_DEADLINE_MS = 7_500;
const EXACT_MODE_MIN_NON_EMPTY_SOURCES = 2;
const EXACT_MODE_MIN_COMPLETED_RATIO = 0.4;

/** mode=fast 轻量快速搜索参数（供 AI 观影助手等高时效场景使用） */
const FAST_MODE_MAX_SITES = 8;
const FAST_MODE_REQUEST_TIMEOUT_MS = 2_500;
const FAST_MODE_OUTER_TIMEOUT_MS = 2_800;
const FAST_MODE_SOFT_DEADLINE_MS = 1_200;
const FAST_MODE_HARD_DEADLINE_MS = 2_600;
const FAST_MODE_MIN_NON_EMPTY_SOURCES = 2;

/**
 * 默认搜索模式的软/硬截止：
 * 源数量增多后，若软截止（3.5s）时命中源不足 3 个且无硬截止兜底，
 * 请求会一直等到所有慢源各自超时（实测可达 40~55s）。
 * 硬截止保证最坏情况也有上界，慢源结果继续在后台回填缓存。
 */
const DEFAULT_SEARCH_SOFT_DEADLINE_MS = 3_500;
const DEFAULT_SEARCH_HARD_DEADLINE_MS = 8_000;
const DEFAULT_SEARCH_MIN_NON_EMPTY_SOURCES = 3;

export async function GET(request: NextRequest) {
  await markRequestScoped();
  const auth = await authenticateSearchRequest(request);
  if ('response' in auth) return auth.response;

  const { searchParams } = new URL(request.url);
  const query = normalizeSearchQuery(searchParams.get('q'));
  const group = searchParams.get('group');
  const forSource = searchParams.get('forSource') || '';
  const mode = (searchParams.get('mode') || '').trim().toLowerCase();
  const isExactMode = mode === 'exact';
  const isFastMode = mode === 'fast';
  const exactTitle = normalizeSearchQuery(searchParams.get('title')) || query;
  const exactYear = (searchParams.get('year') || '').trim();
  const exactType = (searchParams.get('type') || '').trim();

  if (!query) {
    const cacheTime = await getCacheTime();
    return NextResponse.json(
      { results: [] },
      {
        headers: {
          'Cache-Control': `private, max-age=${cacheTime}`,
        },
      },
    );
  }

  try {
    const config = await getConfig();
    const { isAdultSearch, apiSites } = await resolveSearchSites({
      username: auth.username,
      config,
      group,
      forSource,
    });

    const { results, earlyReturned } = await runAggregatedSearch(
      apiSites,
      query,
      {
        signal: request.signal,
        isAdultSearch,
        disableYellowFilter: config.SiteConfig.DisableYellowFilter,
        ...(isExactMode
          ? {
              maxPages: 1,
              exactMatch: {
                queryTitle: exactTitle,
                year: exactYear || undefined,
                searchType: exactType || undefined,
              },
              softDeadline: {
                softDeadlineMs: EXACT_MODE_SOFT_DEADLINE_MS,
                hardDeadlineMs: EXACT_MODE_HARD_DEADLINE_MS,
                minNonEmptySources: EXACT_MODE_MIN_NON_EMPTY_SOURCES,
                minCompletedRatio: EXACT_MODE_MIN_COMPLETED_RATIO,
              },
            }
          : isFastMode
            ? {
                maxPages: 1,
                fast: true,
                maxSites: FAST_MODE_MAX_SITES,
                skipVariants: true,
                requestTimeoutMs: FAST_MODE_REQUEST_TIMEOUT_MS,
                outerTimeoutMs: FAST_MODE_OUTER_TIMEOUT_MS,
                softDeadline: {
                  softDeadlineMs: FAST_MODE_SOFT_DEADLINE_MS,
                  hardDeadlineMs: FAST_MODE_HARD_DEADLINE_MS,
                  minNonEmptySources: FAST_MODE_MIN_NON_EMPTY_SOURCES,
                  earlyExitOnMinNonEmptySources: true,
                },
              }
            : {
                softDeadline: {
                  softDeadlineMs: DEFAULT_SEARCH_SOFT_DEADLINE_MS,
                  hardDeadlineMs: DEFAULT_SEARCH_HARD_DEADLINE_MS,
                  minNonEmptySources: DEFAULT_SEARCH_MIN_NON_EMPTY_SOURCES,
                },
              }),
      },
    );

    if (results.length === 0) {
      return NextResponse.json({ results: [] }, { status: 200 });
    }

    const cacheTime = await getCacheTime();
    // 软截止早退响应采用短 max-age（15s），待后台慢源回填缓存后很快即可拿到完整全集结果
    const effectiveCacheTime = earlyReturned
      ? Math.min(cacheTime, 15)
      : cacheTime;
    const headers: Record<string, string> =
      isAdultSearch || Boolean(forSource)
        ? { 'Cache-Control': 'private, no-store' }
        : {
            'Cache-Control': `private, max-age=${effectiveCacheTime}`,
          };

    return NextResponse.json({ results }, { headers });
  } catch {
    return NextResponse.json({ error: '搜索失败' }, { status: 500 });
  }
}
