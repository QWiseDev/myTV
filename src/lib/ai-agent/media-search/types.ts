import { AsyncLocalStorage } from 'node:async_hooks';

import type { WebSearchResultItem } from '@/lib/ai-agent/types';
import { fetchDoubanWithVerification } from '@/lib/douban-anti-crawler';
import { buildTMDBTitleVariants } from '@/lib/tmdb.client';

const FETCH_TIMEOUT_MS = 6500;

// 请求级取消信号，经 AsyncLocalStorage 透传到底层 fetch，避免逐层改函数签名
export const mediaSearchSignal = new AsyncLocalStorage<
  AbortSignal | undefined
>();

export interface MediaSearchParams {
  query?: string;
  doubanId?: number;
  year?: string;
  mediaType?: 'auto' | 'movie' | 'tv' | 'person';
  seasonNumber?: number;
  episodeNumber?: number;
  includeComments?: boolean;
}

export interface DoubanMediaSummary {
  id: number;
  title: string;
  originalTitle?: string;
  year?: string;
  type: 'movie' | 'tv';
  url: string;
  rating?: number | null;
  ratingCount?: number;
  intro?: string;
  genres?: string[];
  countries?: string[];
  languages?: string[];
  pubdate?: string[];
  episodesCount?: number;
  durations?: string[];
  directors?: string[];
  actors?: Array<{ name: string; roles?: string[] }>;
  hotComments?: Array<{
    rating: number | null;
    comment: string;
    voteCount: number;
    createdAt: string;
  }>;
  candidates?: Array<{
    id: number;
    title: string;
    year?: string;
    type?: string;
    url: string;
  }>;
}

export interface TmdbMediaSummary {
  configured: boolean;
  id?: number;
  mediaType?: 'movie' | 'tv' | 'person';
  title?: string;
  originalTitle?: string;
  year?: string;
  url?: string;
  rating?: number | null;
  voteCount?: number;
  overview?: string;
  genres?: string[];
  countries?: string[];
  runtimeMinutes?: number;
  numberOfSeasons?: number;
  numberOfEpisodes?: number;
  status?: string;
  directors?: string[];
  cast?: Array<{ name: string; character?: string }>;
  episodeDetail?: {
    seasonNumber: number;
    episodeNumber: number;
    name: string;
    airDate?: string;
    overview?: string;
    runtimeMinutes?: number;
  };
  nearbyEpisodes?: Array<{
    episodeNumber: number;
    name: string;
    airDate?: string;
  }>;
  person?: {
    name: string;
    biography?: string;
    birthday?: string;
    placeOfBirth?: string;
    knownForDepartment?: string;
    topWorks?: Array<{
      title: string;
      year?: string;
      mediaType: string;
      character?: string;
      rating?: number;
    }>;
  };
}

export interface MediaSearchResponse {
  query: string;
  douban: DoubanMediaSummary | null;
  tmdb: TmdbMediaSummary;
  /** 供前端复用 citation 卡片渲染豆瓣与 TMDB 权威外链 */
  results: WebSearchResultItem[];
  cached?: boolean;
  error?: string;
}

/**
 * 清洗资源站片名（如「长安的荔枝2025 HD国语」→「长安的荔枝」），提取年份与候选标题。
 */
export function normalizeMediaQuery(
  rawQuery: string,
  explicitYear?: string,
): { variants: string[]; inferredYear?: string } {
  const trimmed = rawQuery.trim();
  if (!trimmed) return { variants: [], inferredYear: explicitYear?.trim() };

  const yearMatch = trimmed.match(
    /(?:^|[^\d])((?:19|20)\d{2})(?=\s*(?:年|[)）]|$|HD|BD|4K|1080P|720P))/i,
  );
  const inferredYear = explicitYear?.trim() || yearMatch?.[1];

  const baseVariants = buildTMDBTitleVariants(trimmed);
  const variants: string[] = [];
  const seen = new Set<string>();

  const push = (val: string) => {
    const cleaned = val
      .replace(/[\s·\-_/]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 1 && !seen.has(cleaned)) {
      seen.add(cleaned);
      variants.push(cleaned);
    }
  };

  const cleanTitle = trimmed
    .replace(
      /(?:HD|BD|4K|1080P|720P|TC|TS)?(?:国语|粤语|中字|双语|原声|未删减|完整版|高清|超清)+\s*$/i,
      '',
    )
    .trim();
  // 资源名尾部常附发行年份，片首及片中的数字可能属于正式片名。
  if (yearMatch && cleanTitle !== trimmed) {
    push(cleanTitle.replace(/(?:19|20)\d{2}$/, ''));
  }
  push(cleanTitle);

  for (const v of baseVariants) {
    push(v);
    const noYear = v.replace(/(?:19|20)\d{2}$/g, '').trim();
    if (noYear !== v) push(noYear);
  }

  return { variants: variants.slice(0, 4), inferredYear };
}

export function cleanSnippet(
  text: string | undefined | null,
  maxLen = 400,
): string {
  if (!text) return '';
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  useDoubanFetcher = false,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const requestSignal = mediaSearchSignal.getStore();
  const onAbort = () => controller.abort();
  if (requestSignal?.aborted) controller.abort();
  else requestSignal?.addEventListener('abort', onAbort, { once: true });
  try {
    const response = useDoubanFetcher
      ? await fetchDoubanWithVerification(url, {
          ...init,
          signal: controller.signal,
        })
      : await fetch(url, {
          ...init,
          signal: controller.signal,
        });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    return (await response.json()) as T;
  } catch (error) {
    if (requestSignal?.aborted) {
      throw error;
    }
    return null;
  } finally {
    clearTimeout(timer);
    requestSignal?.removeEventListener('abort', onAbort);
  }
}
