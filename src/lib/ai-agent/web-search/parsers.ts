import * as cheerio from 'cheerio';

import type { WebSearchResultItem } from '@/lib/ai-agent/types';

export const MAX_RESULTS_DEFAULT = 6;
export const MAX_RESULTS_LIMIT = 8;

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

export function cleanText(
  text: string | undefined | null,
  maxLength = 260,
): string {
  if (!text) return '';
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1)}…`;
}

export function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeDuckDuckGoHref(href: string): string {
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

export function deduplicateResults(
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
