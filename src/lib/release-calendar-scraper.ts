import { load } from 'cheerio/slim';

import { statsDateKey } from './date-utils';
import type { ReleaseCalendarItem, ReleaseCalendarResult } from './types';

type ReleaseType = ReleaseCalendarItem['type'];

const sourcePages = {
  movie: 'https://g.manmankan.com/dy2013/dianying/shijianbiao/',
  tv: 'https://g.manmankan.com/dy2013/dianshiju/shijianbiao/',
};
const sourceIntervalMs = 1000;

export function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)
  );
}

function posterUrl(src: string | undefined, base: string) {
  if (!src) return undefined;
  const url = URL.parse(src, base);
  return url && ['http:', 'https:'].includes(url.protocol)
    ? url.href
    : undefined;
}

function parseReleasePage(html: string, type: ReleaseType) {
  const $ = load(html);
  const now = Date.now();
  const today = statsDateKey(now);
  const items: ReleaseCalendarItem[] = [];
  let recognized = false;

  $('dl.twlist-block, dl.dis_none').each((_, element) => {
    const block = $(element);
    const link = block.find('.dd-d1 a').first();
    const title = link.text().trim();
    const fields = new Map<string, string>();
    block.find('dd > div').each((_, field) => {
      const match = /^([^：:]+)[：:]\s*(.*)$/.exec(
        $(field).text().replace(/\s+/g, ' ').trim(),
      );
      if (match) fields.set(match[1].trim(), match[2].trim());
    });
    const date = fields.get('上映时间');
    if (!title || date === undefined) return;
    recognized = true;
    const releaseDate = date.replaceAll('/', '-');
    if (releaseDate < today || !isCalendarDate(releaseDate) || title === '暂无')
      return;

    const director = fields.get('导演') || '未知';
    const sourceId = link.attr('href') || `${title}_${director}`;
    const id = `${type}_${releaseDate}_${sourceId}`;
    const image = block.find('dt img').first();
    items.push({
      id,
      title,
      type,
      director,
      releaseDate,
      region: fields.get('地区') || '未知',
      genre: fields.get('类型') || '未知',
      actors: fields.get('主演') || '未知',
      cover: posterUrl(
        image.attr('data-original') || image.attr('src'),
        sourcePages[type],
      ),
      source: 'manmankan',
      createdAt: now,
      updatedAt: now,
    });
  });

  if (!recognized) throw new Error('页面中未找到可识别的上映日程');
  return items;
}

async function readSource(type: ReleaseType) {
  try {
    const response = await fetch(sourcePages[type], {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return parseReleasePage(await response.text(), type);
  } catch (error) {
    console.error(`获取上映日程来源 ${type} 失败`, error);
    return null;
  }
}

export async function scrapeReleaseSources() {
  // 两个列表来自同一站点，沿用顺序请求和间隔。
  const movie = await readSource('movie');
  await new Promise((resolve) => setTimeout(resolve, sourceIntervalMs));
  const tv = await readSource('tv');
  return { movie, tv };
}

function countOptions(
  items: ReleaseCalendarItem[],
  field: 'region' | 'genre',
  limit: number,
) {
  const values = new Set<string>();
  for (const item of items) {
    for (const token of item[field].split('/')) {
      const value = token.trim();
      if (value && value !== '全部') values.add(value);
    }
  }
  // API 与页面均支持子串筛选，例如“喜剧”也能匹配“黑色喜剧”。
  return Array.from(values, (value) => ({
    value,
    label: value,
    count: items.filter((item) => item[field].includes(value)).length,
  }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export function buildReleaseCalendar(
  allItems: ReleaseCalendarItem[],
): ReleaseCalendarResult {
  const today = statsDateKey(Date.now());
  const seen = new Set<string>();
  const items = allItems
    .filter((item) => {
      if (item.releaseDate < today) return false;
      // 历史缓存的 id 由截短、去标点的片名生成，可能指向不同作品。
      const key = JSON.stringify([
        item.id,
        item.type,
        item.releaseDate,
        item.title,
        item.director,
      ]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.releaseDate.localeCompare(b.releaseDate));
  const movieCount = items.filter((item) => item.type === 'movie').length;
  return {
    items,
    total: items.length,
    hasMore: false,
    filters: {
      types: [
        { value: 'movie', label: '电影', count: movieCount },
        { value: 'tv', label: '电视剧', count: items.length - movieCount },
      ],
      regions: countOptions(items, 'region', 10),
      genres: countOptions(items, 'genre', 15),
    },
  };
}
