import type { ApiSite } from '@/lib/config';
import { cleanHtmlTags } from '@/lib/html-clean.server';
import type { SearchResult } from '@/lib/types';

export interface ApiSearchItem {
  vod_id: string | number;
  vod_name: string;
  vod_pic: string;
  vod_remarks?: string;
  vod_play_url?: string;
  vod_class?: string;
  vod_year?: string | number;
  vod_content?: string;
  vod_actor?: string;
  vod_director?: string;
  vod_douban_id?: number;
  type_name?: string;
}

export function isMediaUrl(url: string): boolean {
  return /^https?:\/\/.+\.(?:m3u8|mp4)(?:$|[?#])/i.test(url);
}

export function parseVodPlayUrl(vodPlayUrl?: string): {
  episodes: string[];
  titles: string[];
} {
  let episodes: string[] = [];
  let titles: string[] = [];

  if (!vodPlayUrl) {
    return { episodes, titles };
  }

  const vodPlayUrlArray = vodPlayUrl.split('$$$');
  vodPlayUrlArray.forEach((url: string) => {
    const matchEpisodes: string[] = [];
    const matchTitles: string[] = [];
    const titleUrlArray = url.split('#');
    titleUrlArray.forEach((titleUrl: string) => {
      const episodeTitleUrl = titleUrl.split('$');
      const episodeUrl = episodeTitleUrl[1];
      if (episodeTitleUrl.length === 2 && isMediaUrl(episodeUrl)) {
        matchTitles.push(episodeTitleUrl[0]);
        matchEpisodes.push(episodeUrl);
      }
    });
    if (matchEpisodes.length > episodes.length) {
      episodes = matchEpisodes;
      titles = matchTitles;
    }
  });

  return { episodes, titles };
}

/** 统一兼容字符串与数字型 vod_year（如 2025 / '2025-01-01'），防止详情解析抛 TypeError */
export function normalizeVodYear(vodYear: unknown): string {
  if (typeof vodYear === 'number' && Number.isFinite(vodYear)) {
    const match = String(Math.trunc(vodYear)).match(/\d{4}/);
    return match ? match[0] : '';
  }
  if (typeof vodYear === 'string' && vodYear) {
    return vodYear.match(/\d{4}/)?.[0] || '';
  }
  return 'unknown';
}

export function mapApiItemToSearchResult(
  item: ApiSearchItem,
  apiSite: ApiSite,
  override?: {
    id?: string;
    episodes?: string[];
    titles?: string[];
  },
): SearchResult {
  const parsed = override?.episodes
    ? { episodes: override.episodes, titles: override.titles ?? [] }
    : parseVodPlayUrl(item.vod_play_url);

  return {
    id: override?.id ?? String(item.vod_id),
    title:
      typeof item.vod_name === 'string'
        ? item.vod_name.trim().replace(/\s+/g, ' ')
        : '',
    poster: item.vod_pic,
    episodes: parsed.episodes,
    episodes_titles: parsed.titles,
    source: apiSite.key,
    source_name: apiSite.name,
    class: item.vod_class,
    year: normalizeVodYear(item.vod_year),
    desc: cleanHtmlTags(item.vod_content || ''),
    ...(item.vod_actor ? { actors: cleanHtmlTags(item.vod_actor) } : {}),
    ...(item.vod_director
      ? { director: cleanHtmlTags(item.vod_director) }
      : {}),
    type_name: item.type_name,
    douban_id: item.vod_douban_id,
    remarks: item.vod_remarks,
  };
}

/**
 * 计算搜索结果的相关性分数
 */
export function calculateRelevanceScore(
  originalQuery: string,
  variant: string,
  results: SearchResult[],
): number {
  let score = 0;

  score += Math.min(results.length * 10, 100);

  if (variant === originalQuery) {
    score += 1000;
  } else if (variant.includes('：') && originalQuery.includes(' ')) {
    score += 500;
  } else if (variant.includes(':') && originalQuery.includes(' ')) {
    score += 400;
  }

  const originalWords = originalQuery
    .toLowerCase()
    .replace(/[^\w\s\u4e00-\u9fff]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 0);

  results.forEach((result) => {
    const title = result.title.toLowerCase();
    let titleScore = 0;

    let matchedWords = 0;
    originalWords.forEach((word) => {
      if (title.includes(word)) {
        const wordWeight = word.length > 2 ? 100 : 50;
        titleScore += wordWeight;
        matchedWords++;
      }
    });

    if (matchedWords === originalWords.length && originalWords.length > 1) {
      titleScore += 500;
    }

    if (matchedWords < originalWords.length && originalWords.length > 1) {
      titleScore -= 100;
    }

    if (title.length > 50) {
      titleScore -= 20;
    }

    if (result.year && result.year !== 'unknown') {
      const year = parseInt(result.year, 10);
      if (year >= 2020) {
        titleScore += 30;
      } else if (year >= 2010) {
        titleScore += 10;
      }
    }

    score += titleScore;
  });

  return score;
}
