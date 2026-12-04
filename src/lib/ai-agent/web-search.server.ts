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
const SO360_TIMEOUT_MS = 3000;
const DUCKDUCKGO_TIMEOUT_MS = 4500;
const SEARCH_TIMEOUT_MS = 12000;
const CACHE_TTL_SECONDS = 600;
const CACHE_KEY_PREFIX = 'ai-agent-web-search-v2-';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DICTIONARY_TITLE_RE =
  /[（(](?:汉语文字|汉语汉字|汉语词语|汉字|英语单词|常用汉字)[）)]|[-–—|]\s*(?:汉典|汉语国学|新华字典|在线新华字典|百度汉语|剑桥词典|Cambridge Dictionary)|中文\s*[（(]简体[）)]\s*翻译/i;
const DICTIONARY_HOST_RE =
  /(?:^|\.)(?:zdic\.net|hanyuguoxue\.com|xh\.5156edu\.com|hanyu\.baidu\.com|dict\.baidu\.com|dictionary\.cambridge\.org)$/i;
const QUERY_ASKS_DEFINITION_RE =
  /什么意思|释义|字义|词义|读音|拼音|组词|造句|笔顺|部首|翻译|怎么读|怎么写|meaning|definition/i;
const SEGMENT_SPLIT_RE =
  /[\s,，。、；;：:！？!?&/|《》<>「」『』【】[\]()（）"'“”‘’]+/;
const EN_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'what',
  'when',
  'where',
  'how',
  'who',
  'why',
  'are',
  'was',
  'were',
  'has',
  'have',
  'had',
  'about',
  'into',
  'over',
  'after',
  'before',
]);
const GENERIC_CJK_SEGMENTS = new Set([
  '电影',
  '电视剧',
  '剧集',
  '网剧',
  '短剧',
  '综艺',
  '动漫',
  '动画',
  '番剧',
  '新片',
  '新剧',
  '推荐',
  '最新',
  '消息',
  '新闻',
  '近况',
  '剧情',
  '简介',
  '介绍',
  '评价',
  '口碑',
  '影评',
  '剧评',
  '短评',
  '豆瓣',
  '评分',
  '结局',
  '大结局',
  '演员',
  '演员表',
  '主演',
  '导演',
  '什么时候播',
  '什么时候上映',
  '上映时间',
  '播出时间',
  '开播时间',
  '定档',
  '票房',
  '预售',
  '彩蛋',
  '花絮',
  '原著',
  '好看吗',
  '怎么看',
  '在线观看',
]);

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

export function parseDuckDuckGoLiteHtml(
  html: string,
  limit = MAX_RESULTS_DEFAULT,
): WebSearchResultItem[] {
  const $ = cheerio.load(html);
  const results: WebSearchResultItem[] = [];

  $('a.result-link').each((_, element) => {
    const link = $(element);
    const title = cleanText(link.text(), 120);
    const url = normalizeDuckDuckGoHref(link.attr('href') || '');
    const snippet = cleanText(
      link.closest('tr').next('tr').find('.result-snippet').first().text(),
      260,
    );

    if (title && url) {
      results.push({ title, url, snippet, source: 'duckduckgo' });
    }
  });

  return deduplicateResults(results, limit);
}

function isUnrequestedDictionaryResult(
  query: string,
  item: WebSearchResultItem,
): boolean {
  if (QUERY_ASKS_DEFINITION_RE.test(query)) return false;
  if (DICTIONARY_TITLE_RE.test(item.title)) return true;
  try {
    const host = new URL(item.url).hostname;
    if (DICTIONARY_HOST_RE.test(host)) return true;
  } catch {
    // 非法 URL 会在上游去重阶段过滤
  }
  return false;
}

/**
 * 过滤明显跑题、反爬诱饵或仅命中单字释义的低质量网页结果，
 * 避免搜索引擎退化时把无关页面返回给模型并写入缓存。
 */
export function filterRelevantWebResults(
  query: string,
  items: WebSearchResultItem[],
): WebSearchResultItem[] {
  if (items.length === 0) return [];

  const segments = query
    .trim()
    .split(SEGMENT_SPLIT_RE)
    .map((s) => s.trim())
    .filter(Boolean);
  const units = new Set<string>();
  const subjectSegments = new Set<string>();

  for (const segment of segments) {
    const lower = segment.toLowerCase();
    const compactSeg = lower.replace(/[\s\p{P}\p{S}]+/gu, '');

    for (const match of segment.matchAll(/[\u3400-\u9fff]+/g)) {
      const run = match[0];
      if (run.length >= 2) {
        for (let i = 0; i < run.length - 1; i += 1) {
          units.add(run.slice(i, i + 2));
        }
      }
    }

    for (const match of segment.matchAll(/[\u3400-\u9fff]+\d+/g)) {
      units.add(match[0].toLowerCase());
    }

    for (const match of lower.matchAll(/[a-z0-9]{2,}/g)) {
      const token = match[0];
      if (!EN_STOPWORDS.has(token)) {
        units.add(token);
      }
    }

    if (
      /[\u3400-\u9fff]{2,}/.test(compactSeg) &&
      !GENERIC_CJK_SEGMENTS.has(compactSeg)
    ) {
      subjectSegments.add(compactSeg);
    }
  }

  const unitList = Array.from(units);
  const compactQuery = query.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const isMultiSegment = segments.length >= 2;

  return items.filter((item) => {
    if (isUnrequestedDictionaryResult(query, item)) return false;

    const haystack = `${item.title} ${item.snippet}`.toLowerCase();
    const compactHaystack = haystack.replace(/[\s\p{P}\p{S}]+/gu, '');

    if (unitList.length === 0) {
      return compactQuery ? compactHaystack.includes(compactQuery) : true;
    }

    let matchedUnits = 0;
    for (const unit of unitList) {
      if (compactHaystack.includes(unit)) {
        matchedUnits += 1;
      }
    }

    if (unitList.length === 1) {
      return matchedUnits >= 1;
    }
    if (matchedUnits >= 2) {
      return true;
    }

    for (const subject of subjectSegments) {
      if (compactHaystack.includes(subject)) {
        return true;
      }
    }

    return !isMultiSegment && matchedUnits >= 1;
  });
}

async function searchViaBocha(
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

async function searchViaSo360(
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const url = `https://www.so.com/s?q=${encodeURIComponent(query)}`;
  const response = await safeFetch(url, {
    signal,
    headers: { 'User-Agent': BROWSER_USER_AGENT },
  });
  if (!response.ok) return [];
  const $ = cheerio.load(await response.text());
  const results: WebSearchResultItem[] = [];
  $('#main li.res-list').each((_, element) => {
    const row = $(element);
    const link = row.find('h3 a').first();
    const title = link.text().trim();
    const url = link.attr('data-mdurl') || link.attr('href');
    const snippet =
      row.find('.res-list-summary').first().text().trim() ||
      row.find('.res-desc').first().text().trim();
    // 图片、视频等聚合入口也使用 h3，只保留有摘要的网页结果。
    if (title && url && snippet) {
      results.push({ title, url, snippet, source: 'so360' });
    }
  });
  return deduplicateResults(results, limit);
}

async function searchViaGoogleNews(
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const url = `https://news.google.com/rss/search?hl=zh-CN&gl=CN&ceid=CN:zh-Hans&q=${encodeURIComponent(query)}`;
  const response = await safeFetch(url, { signal });
  if (!response.ok) return [];
  const $ = cheerio.load(await response.text(), { xml: true });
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

async function searchViaDuckDuckGo(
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
  if (!challenged) {
    const html = await response.text();
    const results = parseDuckDuckGoHtml(html, limit);
    if (results.length > 0) return results;
    challenged = html.includes('anomaly-modal');
  }

  if (!challenged || signal.aborted) return [];

  const liteUrl = `https://lite.duckduckgo.com/lite/?q=${encodedQuery}`;
  const liteResponse = await safeFetch(liteUrl, { signal, headers });
  if (!liteResponse.ok || liteResponse.status === 202) return [];
  const liteHtml = await liteResponse.text();
  if (liteHtml.includes('anomaly-modal')) return [];
  return parseDuckDuckGoLiteHtml(liteHtml, limit);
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
  if (!response.ok) return [];
  const data = (await response.json().catch(() => null)) as Parameters<
    typeof parseBaiduBaikeCard
  >[0];
  return parseBaiduBaikeCard(data);
}

async function searchViaWikipedia(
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
      run: (signal) => searchViaBocha(query, limit, key, signal),
    });
  }
  if (process.env.TAVILY_API_KEY?.trim()) {
    const key = process.env.TAVILY_API_KEY.trim();
    providers.push({
      name: 'tavily',
      timeoutMs: FETCH_TIMEOUT_MS,
      run: (signal) => searchViaTavily(query, limit, key, signal),
    });
  }
  if (process.env.SERPER_API_KEY?.trim()) {
    const key = process.env.SERPER_API_KEY.trim();
    providers.push({
      name: 'serper',
      timeoutMs: FETCH_TIMEOUT_MS,
      run: (signal) => searchViaSerper(query, limit, key, signal),
    });
  }
  if (process.env.SEARXNG_URL?.trim()) {
    const baseUrl = process.env.SEARXNG_URL.trim();
    providers.push({
      name: 'searxng',
      timeoutMs: FETCH_TIMEOUT_MS,
      run: (signal) => searchViaSearXNG(query, limit, baseUrl, signal),
    });
  }

  const hasCjk = /[\u3400-\u9fff]/.test(query);

  if (/新闻|最新|近况|定档|上映时间|官宣|票房|预售|开播时间/.test(query)) {
    providers.push({
      name: 'google-news',
      timeoutMs: 3000,
      run: (signal) => searchViaGoogleNews(query, limit, signal),
    });
  }
  if (hasCjk) {
    providers.push({
      name: 'so360',
      timeoutMs: SO360_TIMEOUT_MS,
      filterRelevance: true,
      run: (signal) => searchViaSo360(query, limit, signal),
    });
  }
  providers.push({
    name: 'duckduckgo',
    timeoutMs: DUCKDUCKGO_TIMEOUT_MS,
    filterRelevance: true,
    run: (signal) => searchViaDuckDuckGo(query, limit, signal),
  });
  if (!hasCjk) {
    providers.push({
      name: 'so360',
      timeoutMs: SO360_TIMEOUT_MS,
      filterRelevance: true,
      run: (signal) => searchViaSo360(query, limit, signal),
    });
  }
  providers.push(
    { name: 'baike', run: (signal) => searchViaBaiduBaike(query, signal) },
    {
      name: 'wikipedia',
      filterRelevance: true,
      run: (signal) => searchViaWikipedia(query, limit, signal),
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
