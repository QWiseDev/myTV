import { aiCacheDigest } from '@/lib/ai-agent/request.server';
import type {
  WebSearchResponse,
  WebSearchResultItem,
} from '@/lib/ai-agent/types';
import { db } from '@/lib/db';

import {
  filterRelevantWebResults,
  MAX_RESULTS_DEFAULT,
  MAX_RESULTS_LIMIT,
  parseBaiduBaikeCard,
  parseBingSearchHtml,
  parseDuckDuckGoHtml,
  parseDuckDuckGoLiteHtml,
} from './web-search/parsers';
import {
  searchViaBaiduBaike,
  searchViaBocha,
  searchViaDuckDuckGo,
  searchViaGoogleNews,
  searchViaSearXNG,
  searchViaSerper,
  searchViaSo360,
  searchViaTavily,
  searchViaWikipedia,
} from './web-search/providers.server';

export {
  filterRelevantWebResults,
  parseBaiduBaikeCard,
  parseBingSearchHtml,
  parseDuckDuckGoHtml,
  parseDuckDuckGoLiteHtml,
};

const FETCH_TIMEOUT_MS = 8000;
const FALLBACK_TIMEOUT_MS = 4000;
const SO360_TIMEOUT_MS = 3000;
const DUCKDUCKGO_TIMEOUT_MS = 4500;
const SEARCH_TIMEOUT_MS = 12000;
const CACHE_TTL_SECONDS = 600;
const CACHE_KEY_PREFIX = 'ai-agent-web-search-v2-';

/**
 * 优先使用已配置的搜索服务，随后按查询内容选择免密钥来源。
 * 每次采用首个非空结果，并缓存 10 分钟。
 */
export async function performWebSearch(
  rawQuery: string,
  rawLimit = MAX_RESULTS_DEFAULT,
  signal?: AbortSignal,
): Promise<WebSearchResponse> {
  const query = rawQuery.trim().slice(0, 160);
  const limit = Math.min(
    Math.max(Math.floor(rawLimit) || MAX_RESULTS_DEFAULT, 1),
    MAX_RESULTS_LIMIT,
  );

  if (!query) {
    return { query: '', engine: 'none', results: [], error: '搜索关键词为空' };
  }

  const deadline = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
  const searchSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  searchSignal.throwIfAborted();
  const cacheKey = `${CACHE_KEY_PREFIX}${aiCacheDigest(`${query.toLowerCase()}::${limit}`)}`;
  try {
    const cached = (await db.getCache(cacheKey)) as WebSearchResponse | null;
    if (
      !searchSignal.aborted &&
      cached &&
      Array.isArray(cached.results) &&
      cached.results.length > 0
    ) {
      return { ...cached, cached: true };
    }
  } catch {
    // 缓存读取失败不阻塞实时搜索
  }

  const providers: Array<{
    name: string;
    timeoutMs?: number;
    filterRelevance?: boolean;
    run: (signal: AbortSignal) => Promise<WebSearchResultItem[]>;
  }> = [];

  if (process.env.BOCHA_API_KEY?.trim()) {
    const key = process.env.BOCHA_API_KEY.trim();
    providers.push({
      name: 'bocha',
      timeoutMs: FETCH_TIMEOUT_MS,
      run: (s) => searchViaBocha(query, limit, key, s),
    });
  }
  if (process.env.TAVILY_API_KEY?.trim()) {
    const key = process.env.TAVILY_API_KEY.trim();
    providers.push({
      name: 'tavily',
      timeoutMs: FETCH_TIMEOUT_MS,
      run: (s) => searchViaTavily(query, limit, key, s),
    });
  }
  if (process.env.SERPER_API_KEY?.trim()) {
    const key = process.env.SERPER_API_KEY.trim();
    providers.push({
      name: 'serper',
      timeoutMs: FETCH_TIMEOUT_MS,
      run: (s) => searchViaSerper(query, limit, key, s),
    });
  }
  if (process.env.SEARXNG_URL?.trim()) {
    const baseUrl = process.env.SEARXNG_URL.trim();
    providers.push({
      name: 'searxng',
      timeoutMs: FETCH_TIMEOUT_MS,
      run: (s) => searchViaSearXNG(query, limit, baseUrl, s),
    });
  }

  const hasCjk = /[\u3400-\u9fff]/.test(query);

  if (/新闻|最新|近况|定档|上映时间|官宣|票房|预售|开播时间/.test(query)) {
    providers.push({
      name: 'google-news',
      timeoutMs: 3000,
      run: (s) => searchViaGoogleNews(query, limit, s),
    });
  }
  if (hasCjk) {
    providers.push({
      name: 'so360',
      timeoutMs: SO360_TIMEOUT_MS,
      filterRelevance: true,
      run: (s) => searchViaSo360(query, limit, s),
    });
  }
  providers.push({
    name: 'duckduckgo',
    timeoutMs: DUCKDUCKGO_TIMEOUT_MS,
    filterRelevance: true,
    run: (s) => searchViaDuckDuckGo(query, limit, s),
  });
  if (!hasCjk) {
    providers.push({
      name: 'so360',
      timeoutMs: SO360_TIMEOUT_MS,
      filterRelevance: true,
      run: (s) => searchViaSo360(query, limit, s),
    });
  }
  providers.push(
    { name: 'baike', run: (s) => searchViaBaiduBaike(query, s) },
    {
      name: 'wikipedia',
      filterRelevance: true,
      run: (s) => searchViaWikipedia(query, limit, s),
    },
  );

  for (const provider of providers) {
    searchSignal.throwIfAborted();
    const providerSignal = AbortSignal.any([
      searchSignal,
      AbortSignal.timeout(provider.timeoutMs ?? FALLBACK_TIMEOUT_MS),
    ]);
    try {
      const rawResults = await provider.run(providerSignal);
      searchSignal.throwIfAborted();
      const results = provider.filterRelevance
        ? filterRelevantWebResults(query, rawResults)
        : rawResults;
      if (results.length > 0) {
        const payload: WebSearchResponse = {
          query,
          engine: provider.name,
          results,
        };
        try {
          await db.setCache(cacheKey, payload, CACHE_TTL_SECONDS);
        } catch {
          // 忽略缓存写入异常
        }
        return payload;
      }
    } catch (error) {
      searchSignal.throwIfAborted();
      console.warn(
        `[ai-agent] web search provider "${provider.name}" failed:`,
        error,
      );
    }
  }

  return {
    query,
    engine: 'none',
    results: [],
    error: '暂未搜索到相关网页结果，请更换关键词重试',
  };
}
