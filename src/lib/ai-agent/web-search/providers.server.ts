import * as cheerio from 'cheerio';

import type { WebSearchResultItem } from '@/lib/ai-agent/types';
import { safeFetch } from '@/lib/url-safety';
import { readResponseTextWithLimit } from '@/lib/url-safety/response-limits';

import {
  deduplicateResults,
  parseBaiduBaikeCard,
  parseDuckDuckGoHtml,
  parseDuckDuckGoLiteHtml,
} from './parsers';

const MAX_HTML_RESPONSE_BYTES = 4 * 1024 * 1024;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function cancelBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

export async function searchViaBocha(
  query: string,
  limit: number,
  apiKey: string,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const response = await safeFetch('https://api.bochaai.com/v1/web-search', {
    signal,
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
  });
  if (!response.ok) {
    await cancelBody(response);
    return [];
  }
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

export async function searchViaTavily(
  query: string,
  limit: number,
  apiKey: string,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const response = await safeFetch('https://api.tavily.com/search', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      max_results: limit,
      search_depth: 'basic',
    }),
  });
  if (!response.ok) {
    await cancelBody(response);
    return [];
  }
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

export async function searchViaSerper(
  query: string,
  limit: number,
  apiKey: string,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const response = await safeFetch('https://google.serper.dev/search', {
    signal,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-KEY': apiKey,
    },
    body: JSON.stringify({ q: query, num: limit, hl: 'zh-cn' }),
  });
  if (!response.ok) {
    await cancelBody(response);
    return [];
  }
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

export async function searchViaSearXNG(
  query: string,
  limit: number,
  baseUrl: string,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const endpoint = new URL(baseUrl.trim());
  endpoint.pathname = `${endpoint.pathname.replace(/\/+$/, '')}/search`;
  endpoint.searchParams.set('q', query);
  endpoint.searchParams.set('format', 'json');
  endpoint.searchParams.set('language', 'zh-CN');

  const response = await safeFetch(endpoint.toString(), {
    signal,
    allowPrivateNetwork: true,
    headers: {
      Accept: 'application/json',
      'User-Agent': BROWSER_USER_AGENT,
    },
  });
  if (!response.ok) {
    await cancelBody(response);
    return [];
  }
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

export async function searchViaSo360(
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const url = `https://www.so.com/s?q=${encodeURIComponent(query)}`;
  const response = await safeFetch(url, {
    signal,
    headers: { 'User-Agent': BROWSER_USER_AGENT },
  });
  if (!response.ok) {
    await cancelBody(response);
    return [];
  }
  const html = await readResponseTextWithLimit(
    response,
    MAX_HTML_RESPONSE_BYTES,
  );
  const $ = cheerio.load(html);
  const results: WebSearchResultItem[] = [];
  $('#main li.res-list').each((_, element) => {
    const row = $(element);
    const link = row.find('h3 a').first();
    const title = link.text().trim();
    const itemUrl = link.attr('data-mdurl') || link.attr('href');
    const snippet =
      row.find('.res-list-summary').first().text().trim() ||
      row.find('.res-desc').first().text().trim();
    if (title && itemUrl && snippet) {
      results.push({ title, url: itemUrl, snippet, source: 'so360' });
    }
  });
  return deduplicateResults(results, limit);
}

export async function searchViaGoogleNews(
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const url = `https://news.google.com/rss/search?hl=zh-CN&gl=CN&ceid=CN:zh-Hans&q=${encodeURIComponent(query)}`;
  const response = await safeFetch(url, { signal });
  if (!response.ok) {
    await cancelBody(response);
    return [];
  }
  const xml = await readResponseTextWithLimit(
    response,
    MAX_HTML_RESPONSE_BYTES,
  );
  const $ = cheerio.load(xml, { xml: true });
  const results: WebSearchResultItem[] = [];
  $('rss > channel > item').each((_, element) => {
    const item = $(element);
    const title = item.children('title').text().trim();
    if (!title) return;
    const publisher = item.children('source').text().trim();
    const published = Date.parse(item.children('pubDate').text());
    const date = Number.isFinite(published)
      ? new Date(published).toISOString().slice(0, 10)
      : '';
    results.push({
      title,
      url: item.children('link').text(),
      snippet: [date, publisher].filter(Boolean).join(' · '),
      source: 'google-news',
    });
  });
  return deduplicateResults(results, limit);
}

export async function searchViaDuckDuckGo(
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const headers = {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
  const encodedQuery = encodeURIComponent(query);
  const htmlUrl = `https://html.duckduckgo.com/html/?q=${encodedQuery}`;
  const response = await safeFetch(htmlUrl, { signal, headers });

  let challenged = !response.ok || response.status === 202;
  if (challenged) {
    await cancelBody(response);
  } else {
    const html = await readResponseTextWithLimit(
      response,
      MAX_HTML_RESPONSE_BYTES,
    );
    const results = parseDuckDuckGoHtml(html, limit);
    if (results.length > 0) return results;
    challenged = html.includes('anomaly-modal');
  }

  if (!challenged || signal.aborted) return [];

  const liteUrl = `https://lite.duckduckgo.com/lite/?q=${encodedQuery}`;
  const liteResponse = await safeFetch(liteUrl, { signal, headers });
  if (!liteResponse.ok || liteResponse.status === 202) {
    await cancelBody(liteResponse);
    return [];
  }
  const liteHtml = await readResponseTextWithLimit(
    liteResponse,
    MAX_HTML_RESPONSE_BYTES,
  );
  if (liteHtml.includes('anomaly-modal')) return [];
  return parseDuckDuckGoLiteHtml(liteHtml, limit);
}

export async function searchViaBaiduBaike(
  query: string,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const entityKey = query.trim();
  if (/\s/.test(entityKey) || entityKey.length > 40) return [];

  const url = `https://baike.baidu.com/api/openapi/BaikeLemmaCardApi?scope=103&format=json&appid=379020&bk_key=${encodeURIComponent(entityKey)}&bk_length=600`;
  const response = await safeFetch(url, {
    signal,
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'application/json',
    },
  });
  if (!response.ok) {
    await cancelBody(response);
    return [];
  }
  const data = (await response.json().catch(() => null)) as Parameters<
    typeof parseBaiduBaikeCard
  >[0];
  return parseBaiduBaikeCard(data);
}

export async function searchViaWikipedia(
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const url = `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query,
  )}&format=json&utf8=1&srlimit=${limit}`;
  const response = await safeFetch(url, {
    signal,
    headers: {
      'User-Agent': 'KlmTV-AI-Agent/1.0 (https://github.com)',
      Accept: 'application/json',
    },
  });
  if (!response.ok) {
    await cancelBody(response);
    return [];
  }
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
