import * as cheerio from 'cheerio';

import { aiCacheDigest } from '@/lib/ai-agent/request.server';
import type {
  WebSearchResponse,
  WebSearchResultItem,
} from '@/lib/ai-agent/types';
import { db } from '@/lib/db';
import { safeFetch } from '@/lib/url-safety';

const MAX_RESULTS_DEFAULT = 6;
const MAX_RESULTS_LIMIT = 8;
const FETCH_TIMEOUT_MS = 8000;
const FALLBACK_TIMEOUT_MS = 4000;
const CACHE_TTL_SECONDS = 600;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function cleanText(text: string | undefined | null, maxLength = 260): string {
  if (!text) return '';
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1)}…`;
}

function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeDuckDuckGoHref(href: string): string {
  const trimmed = href.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) {
    return normalizeDuckDuckGoHref(`https:${trimmed}`);
  }
  try {
    const parsed = new URL(trimmed, 'https://html.duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    if (uddg && isValidHttpUrl(uddg)) {
      return uddg;
    }
    return isValidHttpUrl(parsed.toString()) ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function deduplicateResults(
  items: WebSearchResultItem[],
  limit: number,
): WebSearchResultItem[] {
  const seen = new Set<string>();
  const deduped: WebSearchResultItem[] = [];

  for (const item of items) {
    const urlKey = item.url.trim();
    if (!urlKey || seen.has(urlKey) || !isValidHttpUrl(urlKey)) continue;
    seen.add(urlKey);
    deduped.push({
      title: cleanText(item.title, 120) || urlKey,
      url: urlKey,
      snippet: cleanText(item.snippet, 260),
      source: item.source,
    });
    if (deduped.length >= limit) break;
  }

  return deduped;
}

export function parseBingSearchHtml(
  html: string,
  limit = MAX_RESULTS_DEFAULT,
): WebSearchResultItem[] {
  const $ = cheerio.load(html);
  const results: WebSearchResultItem[] = [];

  $('li.b_algo').each((_, element) => {
    const $el = $(element);
    const link = $el.find('h2 a').first();
    const title = cleanText(link.text(), 120);
    const url = (link.attr('href') || '').trim();
    const snippet = cleanText(
      $el.find('.b_caption p').first().text() ||
        $el.find('p').first().text() ||
        $el.find('.b_snippet').first().text(),
      260,
    );

    if (title && isValidHttpUrl(url)) {
      results.push({ title, url, snippet, source: 'bing' });
    }
  });

  return deduplicateResults(results, limit);
}

export function parseDuckDuckGoHtml(
  html: string,
  limit = MAX_RESULTS_DEFAULT,
): WebSearchResultItem[] {
  const $ = cheerio.load(html);
  const results: WebSearchResultItem[] = [];

  $('.result').each((_, element) => {
    const $el = $(element);
    const link = $el.find('.result__a').first();
    const title = cleanText(link.text(), 120);
    const url = normalizeDuckDuckGoHref(link.attr('href') || '');
    const snippet = cleanText($el.find('.result__snippet').first().text(), 260);

    if (title && url) {
      results.push({ title, url, snippet, source: 'duckduckgo' });
    }
  });

  return deduplicateResults(results, limit);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit & { allowPrivateNetwork?: boolean } = {},
): Promise<Response> {
  return safeFetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

async function searchViaBocha(
  query: string,
  limit: number,
  apiKey: string,
): Promise<WebSearchResultItem[]> {
  const response = await fetchWithTimeout(
    'https://api.bochaai.com/v1/web-search',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        count: limit,
        summary: true,
      }),
    },
  );
  if (!response.ok) return [];
  const data = (await response.json()) as {
    data?: {
      webPages?: {
        value?: Array<{
          name?: string;
          url?: string;
          summary?: string;
          snippet?: string;
        }>;
      };
    };
  };
  return deduplicateResults(
    (data.data?.webPages?.value || []).map((item) => ({
      title: item.name || '',
      url: item.url || '',
      snippet: item.summary || item.snippet || '',
      source: 'bocha',
    })),
    limit,
  );
}

async function searchViaTavily(
  query: string,
  limit: number,
  apiKey: string,
): Promise<WebSearchResultItem[]> {
  const response = await fetchWithTimeout('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      max_results: limit,
      search_depth: 'basic',
    }),
  });
  if (!response.ok) return [];
  const data = (await response.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };
  return deduplicateResults(
    (data.results || []).map((item) => ({
      title: item.title || '',
      url: item.url || '',
      snippet: item.content || '',
      source: 'tavily',
    })),
    limit,
  );
}

async function searchViaSerper(
  query: string,
  limit: number,
  apiKey: string,
): Promise<WebSearchResultItem[]> {
  const response = await fetchWithTimeout('https://google.serper.dev/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-KEY': apiKey,
    },
    body: JSON.stringify({ q: query, num: limit, hl: 'zh-cn' }),
  });
  if (!response.ok) return [];
  const data = (await response.json()) as {
    organic?: Array<{ title?: string; link?: string; snippet?: string }>;
  };
  return deduplicateResults(
    (data.organic || []).map((item) => ({
      title: item.title || '',
      url: item.link || '',
      snippet: item.snippet || '',
      source: 'serper',
    })),
    limit,
  );
}

async function searchViaSearXNG(
  query: string,
  limit: number,
  baseUrl: string,
): Promise<WebSearchResultItem[]> {
  const endpoint = new URL(baseUrl.trim());
  endpoint.pathname = `${endpoint.pathname.replace(/\/+$/, '')}/search`;
  endpoint.searchParams.set('q', query);
  endpoint.searchParams.set('format', 'json');
  endpoint.searchParams.set('language', 'zh-CN');

  const response = await fetchWithTimeout(endpoint.toString(), {
    allowPrivateNetwork: true,
    headers: {
      Accept: 'application/json',
      'User-Agent': BROWSER_USER_AGENT,
    },
  });
  if (!response.ok) return [];
  const data = (await response.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };
  return deduplicateResults(
    (data.results || []).map((item) => ({
      title: item.title || '',
      url: item.url || '',
      snippet: item.content || '',
      source: 'searxng',
    })),
    limit,
  );
}

async function searchViaBing(
  query: string,
  limit: number,
): Promise<WebSearchResultItem[]> {
  const url = `https://cn.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-CN&cc=CN`;
  const response = await fetchWithTimeout(url, {
    signal: AbortSignal.timeout(FALLBACK_TIMEOUT_MS),
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  });
  if (!response.ok) return [];
  const html = await response.text();
  return parseBingSearchHtml(html, limit);
}

async function searchViaDuckDuckGo(
  query: string,
  limit: number,
): Promise<WebSearchResultItem[]> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const response = await fetchWithTimeout(url, {
    signal: AbortSignal.timeout(FALLBACK_TIMEOUT_MS),
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  });
  if (!response.ok) return [];
  const html = await response.text();
  return parseDuckDuckGoHtml(html, limit);
}

export function parseBaiduBaikeCard(
  data: {
    title?: string;
    url?: string;
    abstract?: string;
    desc?: string;
    card?: Array<{ name?: string; value?: string[] }>;
  } | null,
): WebSearchResultItem[] {
  if (!data?.title || !data.url || !isValidHttpUrl(data.url)) return [];
  const cardFacts = (data.card || [])
    .slice(0, 6)
    .map((c) => {
      const val = Array.isArray(c.value)
        ? c.value
            .map((v) => cheerio.load(`<div>${v}</div>`).text().trim())
            .filter(Boolean)
            .join('/')
        : '';
      return c.name && val ? `${c.name}:${val}` : '';
    })
    .filter(Boolean)
    .join('；');

  const snippet = cleanText(
    [data.abstract || data.desc || '', cardFacts].filter(Boolean).join(' | '),
    260,
  );

  return [
    {
      title: `${cleanText(data.title, 100)} - 百度百科`,
      url: data.url,
      snippet,
      source: 'baike',
    },
  ];
}

async function searchViaBaiduBaike(
  query: string,
): Promise<WebSearchResultItem[]> {
  const entityKey = query.trim();
  if (/\s/.test(entityKey) || entityKey.length > 40) return [];

  const url = `https://baike.baidu.com/api/openapi/BaikeLemmaCardApi?scope=103&format=json&appid=379020&bk_key=${encodeURIComponent(entityKey)}&bk_length=600`;
  const response = await fetchWithTimeout(url, {
    signal: AbortSignal.timeout(FALLBACK_TIMEOUT_MS),
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'application/json',
    },
  });
  if (!response.ok) return [];
  const data = (await response.json().catch(() => null)) as Parameters<
    typeof parseBaiduBaikeCard
  >[0];
  return parseBaiduBaikeCard(data);
}

async function searchViaWikipedia(
  query: string,
  limit: number,
): Promise<WebSearchResultItem[]> {
  const url = `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query,
  )}&format=json&utf8=1&srlimit=${limit}`;
  const response = await fetchWithTimeout(url, {
    signal: AbortSignal.timeout(FALLBACK_TIMEOUT_MS),
    headers: {
      'User-Agent': 'KlmTV-AI-Agent/1.0 (https://github.com)',
      Accept: 'application/json',
    },
  });
  if (!response.ok) return [];
  const data = (await response.json()) as {
    query?: {
      search?: Array<{ title?: string; snippet?: string }>;
    };
  };
  return deduplicateResults(
    (data.query?.search || []).map((item) => {
      const title = item.title || '';
      const plainSnippet = item.snippet
        ? cheerio.load(`<div>${item.snippet}</div>`).text()
        : '';
      return {
        title,
        url: `https://zh.wikipedia.org/wiki/${encodeURIComponent(title)}`,
        snippet: plainSnippet,
        source: 'wikipedia',
      };
    }),
    limit,
  );
}

/**
 * 执行服务端联网搜索：
 * 1. 若配置了 TAVILY_API_KEY / SERPER_API_KEY / SEARXNG_URL 则优先使用；
 * 2. 否则按 Bing -> DuckDuckGo -> 中文维基百科 依次降级，保障开箱可用；
 * 3. 结果短时缓存（10 分钟），降低重复外呼延迟与风控概率。
 */
export async function performWebSearch(
  rawQuery: string,
  rawLimit = MAX_RESULTS_DEFAULT,
): Promise<WebSearchResponse> {
  const query = rawQuery.trim().slice(0, 160);
  const limit = Math.min(
    Math.max(Math.floor(rawLimit) || MAX_RESULTS_DEFAULT, 1),
    MAX_RESULTS_LIMIT,
  );

  if (!query) {
    return { query: '', engine: 'none', results: [], error: '搜索关键词为空' };
  }

  const cacheKey = `ai-agent-web-search-${aiCacheDigest(`${query.toLowerCase()}::${limit}`)}`;
  try {
    const cached = (await db.getCache(cacheKey)) as WebSearchResponse | null;
    if (cached && Array.isArray(cached.results) && cached.results.length > 0) {
      return { ...cached, cached: true };
    }
  } catch {
    // 缓存读取失败不阻塞实时搜索
  }

  const providers: Array<{
    name: string;
    run: () => Promise<WebSearchResultItem[]>;
  }> = [];

  if (process.env.BOCHA_API_KEY?.trim()) {
    const key = process.env.BOCHA_API_KEY.trim();
    providers.push({
      name: 'bocha',
      run: () => searchViaBocha(query, limit, key),
    });
  }
  if (process.env.TAVILY_API_KEY?.trim()) {
    const key = process.env.TAVILY_API_KEY.trim();
    providers.push({
      name: 'tavily',
      run: () => searchViaTavily(query, limit, key),
    });
  }
  if (process.env.SERPER_API_KEY?.trim()) {
    const key = process.env.SERPER_API_KEY.trim();
    providers.push({
      name: 'serper',
      run: () => searchViaSerper(query, limit, key),
    });
  }
  if (process.env.SEARXNG_URL?.trim()) {
    const baseUrl = process.env.SEARXNG_URL.trim();
    providers.push({
      name: 'searxng',
      run: () => searchViaSearXNG(query, limit, baseUrl),
    });
  }

  providers.push(
    { name: 'bing', run: () => searchViaBing(query, limit) },
    { name: 'duckduckgo', run: () => searchViaDuckDuckGo(query, limit) },
    { name: 'baike', run: () => searchViaBaiduBaike(query) },
    { name: 'wikipedia', run: () => searchViaWikipedia(query, limit) },
  );

  for (const provider of providers) {
    try {
      const results = await provider.run();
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
