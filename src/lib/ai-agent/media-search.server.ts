import { AsyncLocalStorage } from 'node:async_hooks';

import { aiCacheDigest } from '@/lib/ai-agent/request.server';
import type { WebSearchResultItem } from '@/lib/ai-agent/types';
import { getConfig } from '@/lib/config';
import { db } from '@/lib/db';
import { fetchDoubanWithVerification } from '@/lib/douban-anti-crawler';
import { buildTMDBTitleVariants } from '@/lib/tmdb.client';

const DOUBAN_SUGGEST_URL = 'https://movie.douban.com/j/subject_suggest';
const DOUBAN_REXAR_BASE = 'https://m.douban.com/rexxar/api/v2';
const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const FETCH_TIMEOUT_MS = 6500;
const MEDIA_CACHE_TTL_SECONDS = 1800;

const REXAR_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://movie.douban.com/explore',
  Origin: 'https://movie.douban.com',
};

// 请求级取消信号，经 AsyncLocalStorage 透传到底层 fetch，避免逐层改函数签名
const mediaSearchSignal = new AsyncLocalStorage<AbortSignal | undefined>();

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
  if (yearMatch && cleanTitle !== trimmed)
    push(cleanTitle.replace(/(?:19|20)\d{2}$/, ''));
  push(cleanTitle);

  for (const v of baseVariants) {
    push(v);
    const noYear = v.replace(/(?:19|20)\d{2}$/g, '').trim();
    if (noYear !== v) push(noYear);
  }

  return { variants: variants.slice(0, 4), inferredYear };
}

function cleanSnippet(text: string | undefined | null, maxLen = 400): string {
  if (!text) return '';
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  useDoubanFetcher = false,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  // 合并请求级取消信号：客户端断开时立即中止豆瓣/TMDB 请求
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
    if (!response.ok) return null;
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

interface DoubanSuggestItem {
  id?: string;
  title?: string;
  year?: string;
  type?: string;
  url?: string;
}

interface DoubanRexarSubject {
  id?: string;
  title?: string;
  original_title?: string;
  year?: string;
  type?: string;
  intro?: string;
  genres?: string[];
  countries?: string[];
  languages?: string[];
  pubdate?: string[];
  episodes_count?: number;
  durations?: string[];
  rating?: { value?: number; count?: number };
  directors?: Array<{ name?: string }>;
  actors?: Array<{ name?: string; roles?: string[] }>;
}

interface DoubanRexarInterestsResponse {
  interests?: Array<{
    comment?: string;
    vote_count?: number;
    create_time?: string;
    rating?: { value?: number };
  }>;
}

async function searchDoubanMedia(
  variants: string[],
  options: {
    doubanId?: number;
    year?: string;
    mediaType?: MediaSearchParams['mediaType'];
    includeComments: boolean;
  },
): Promise<DoubanMediaSummary | null> {
  let targetId =
    options.doubanId && options.doubanId > 0 ? options.doubanId : null;
  let preferredType: 'movie' | 'tv' | null =
    options.mediaType === 'movie' || options.mediaType === 'tv'
      ? options.mediaType
      : null;
  let candidates: DoubanMediaSummary['candidates'] = [];

  if (!targetId) {
    for (const variant of variants) {
      const list = await fetchJsonWithTimeout<DoubanSuggestItem[]>(
        `${DOUBAN_SUGGEST_URL}?q=${encodeURIComponent(variant)}`,
        {
          headers: {
            Accept: 'application/json, text/plain, */*',
            Referer: 'https://movie.douban.com/',
          },
        },
        true,
      );
      if (!Array.isArray(list) || list.length === 0) continue;

      const mediaOnly = list.filter(
        (item) =>
          item?.id &&
          /^\d+$/.test(item.id) &&
          (item.type === 'movie' || item.type === 'tv' || !item.type),
      );
      if (mediaOnly.length === 0) continue;

      candidates = mediaOnly.slice(0, 5).map((item) => ({
        id: Number(item.id),
        title: item.title || '',
        year: item.year || undefined,
        type: item.type || undefined,
        url: `https://movie.douban.com/subject/${item.id}/`,
      }));

      const matched =
        mediaOnly.find(
          (item) =>
            item.title?.trim() === variant &&
            (!options.year || item.year?.trim() === options.year) &&
            (!preferredType || item.type === preferredType),
        ) ??
        mediaOnly.find(
          (item) =>
            item.title?.trim() === variant &&
            (!options.year || item.year?.trim() === options.year),
        ) ??
        mediaOnly.find((item) => item.title?.trim() === variant) ??
        (options.year
          ? mediaOnly.find((item) => item.year?.trim() === options.year)
          : undefined) ??
        mediaOnly[0];

      if (matched?.id) {
        targetId = Number(matched.id);
        if (matched.type === 'movie' || matched.type === 'tv') {
          preferredType = matched.type;
        }
        break;
      }
    }
  }

  if (!targetId) return null;

  const kinds: Array<'movie' | 'tv'> =
    preferredType === 'tv' ? ['tv', 'movie'] : ['movie', 'tv'];

  let subject: DoubanRexarSubject | null = null;
  let resolvedKind: 'movie' | 'tv' = kinds[0];

  for (const kind of kinds) {
    const data = await fetchJsonWithTimeout<DoubanRexarSubject>(
      `${DOUBAN_REXAR_BASE}/${kind}/${targetId}`,
      { headers: REXAR_HEADERS },
      true,
    );
    if (data && data.title) {
      subject = data;
      resolvedKind = kind;
      break;
    }
  }

  const subjectUrl = `https://movie.douban.com/subject/${targetId}/`;

  if (!subject) {
    const fallbackCandidate = candidates.find((c) => c.id === targetId);
    if (!fallbackCandidate) return null;
    return {
      id: targetId,
      title: fallbackCandidate.title,
      year: fallbackCandidate.year,
      type: resolvedKind,
      url: subjectUrl,
      candidates,
    };
  }

  let hotComments: DoubanMediaSummary['hotComments'];
  if (options.includeComments) {
    const commentsResp =
      await fetchJsonWithTimeout<DoubanRexarInterestsResponse>(
        `${DOUBAN_REXAR_BASE}/${resolvedKind}/${targetId}/interests?count=6&order_by=hot&following=0`,
        { headers: REXAR_HEADERS },
        true,
      );
    if (Array.isArray(commentsResp?.interests)) {
      hotComments = commentsResp.interests
        .filter((item) => Boolean(item?.comment?.trim()))
        .slice(0, 6)
        .map((item) => ({
          rating:
            typeof item.rating?.value === 'number' ? item.rating.value : null,
          comment: cleanSnippet(item.comment, 220),
          voteCount: item.vote_count || 0,
          createdAt: item.create_time || '',
        }));
    }
  }

  return {
    id: targetId,
    title: subject.title || '',
    originalTitle: subject.original_title || undefined,
    year: subject.year || undefined,
    type: resolvedKind,
    url: subjectUrl,
    rating:
      typeof subject.rating?.value === 'number' && subject.rating.value > 0
        ? subject.rating.value
        : null,
    ratingCount: subject.rating?.count || undefined,
    intro: cleanSnippet(subject.intro, 600),
    genres: subject.genres?.slice(0, 8),
    countries: subject.countries?.slice(0, 6),
    languages: subject.languages?.slice(0, 6),
    pubdate: subject.pubdate?.slice(0, 4),
    episodesCount: subject.episodes_count || undefined,
    durations: subject.durations?.slice(0, 3),
    directors: subject.directors
      ?.map((d) => d.name?.trim())
      .filter((n): n is string => Boolean(n))
      .slice(0, 6),
    actors: subject.actors
      ?.filter((a) => Boolean(a.name?.trim()))
      .slice(0, 12)
      .map((a) => ({
        name: a.name?.trim() || '',
        roles: a.roles?.filter(Boolean).slice(0, 2),
      })),
    ...(hotComments && hotComments.length > 0 ? { hotComments } : {}),
    ...(candidates.length > 1 ? { candidates } : {}),
  };
}

interface TmdbMultiItem {
  id: number;
  media_type?: 'movie' | 'tv' | 'person';
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  popularity?: number;
}

interface TmdbMediaDetails {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview?: string;
  vote_average?: number;
  vote_count?: number;
  release_date?: string;
  first_air_date?: string;
  runtime?: number;
  episode_run_time?: number[];
  number_of_seasons?: number;
  number_of_episodes?: number;
  status?: string;
  genres?: Array<{ name?: string }>;
  production_countries?: Array<{ name?: string; iso_3166_1?: string }>;
  credits?: {
    cast?: Array<{ name?: string; character?: string }>;
    crew?: Array<{ name?: string; job?: string }>;
  };
}

interface TmdbSeasonResponse {
  season_number?: number;
  episodes?: Array<{
    episode_number?: number;
    name?: string;
    air_date?: string;
    overview?: string;
    runtime?: number;
  }>;
}

interface TmdbPersonDetails {
  id: number;
  name?: string;
  biography?: string;
  birthday?: string;
  place_of_birth?: string;
  known_for_department?: string;
  combined_credits?: {
    cast?: Array<{
      title?: string;
      name?: string;
      media_type?: string;
      character?: string;
      release_date?: string;
      first_air_date?: string;
      vote_average?: number;
      popularity?: number;
    }>;
  };
}

async function fetchTmdbJson<T>(
  path: string,
  apiKey: string,
  params: Record<string, string> = {},
  language = 'zh-CN',
): Promise<T | null> {
  // v4 Read Access Token（JWT，eyJ 开头）走 Authorization: Bearer 头；v3 key 走 api_key 参数
  const useBearer = apiKey.startsWith('eyJ');
  const url = new URL(`${TMDB_API_BASE}${path}`);
  if (!useBearer) {
    url.searchParams.set('api_key', apiKey);
  }
  url.searchParams.set('language', language);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return fetchJsonWithTimeout<T>(url.toString(), {
    headers: {
      Accept: 'application/json',
      ...(useBearer ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
  });
}

async function searchTmdbMedia(
  variants: string[],
  options: {
    year?: string;
    mediaType?: MediaSearchParams['mediaType'];
    seasonNumber?: number;
    episodeNumber?: number;
  },
): Promise<TmdbMediaSummary> {
  const config = await getConfig();
  const apiKey = config.SiteConfig?.TMDBApiKey?.trim();
  const tmdbLanguage = config.SiteConfig?.TMDBLanguage?.trim() || 'zh-CN';
  if (!apiKey) {
    return { configured: false };
  }

  let matched: TmdbMultiItem | undefined;
  for (const variant of variants) {
    const searchResp = await fetchTmdbJson<{ results?: TmdbMultiItem[] }>(
      '/search/multi',
      apiKey,
      { query: variant, include_adult: 'false', page: '1' },
      tmdbLanguage,
    );
    const list = (searchResp?.results || []).filter((item) => {
      if (!item?.id || !item.media_type) return false;
      if (options.mediaType && options.mediaType !== 'auto') {
        return item.media_type === options.mediaType;
      }
      return true;
    });
    if (list.length === 0) continue;

    const getName = (item: TmdbMultiItem) =>
      (item.title || item.name || '').trim();
    const getYear = (item: TmdbMultiItem) =>
      (item.release_date || item.first_air_date || '').slice(0, 4);

    matched =
      list.find(
        (item) =>
          getName(item) === variant &&
          (!options.year || getYear(item) === options.year),
      ) ??
      list.find((item) => getName(item) === variant) ??
      (options.year
        ? list.find((item) => getYear(item) === options.year)
        : undefined) ??
      [...list].sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];

    if (matched) break;
  }

  if (!matched || !matched.media_type) {
    return { configured: true };
  }

  if (matched.media_type === 'person') {
    const person = await fetchTmdbJson<TmdbPersonDetails>(
      `/person/${matched.id}`,
      apiKey,
      { append_to_response: 'combined_credits' },
      tmdbLanguage,
    );
    if (!person) return { configured: true };

    const topWorks = (person.combined_credits?.cast || [])
      .filter((w) => Boolean(w.title || w.name))
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
      .slice(0, 10)
      .map((w) => ({
        title: w.title || w.name || '',
        year:
          (w.release_date || w.first_air_date || '').slice(0, 4) || undefined,
        mediaType: w.media_type || 'movie',
        character: w.character || undefined,
        rating:
          typeof w.vote_average === 'number' && w.vote_average > 0
            ? Number(w.vote_average.toFixed(1))
            : undefined,
      }));

    return {
      configured: true,
      id: person.id,
      mediaType: 'person',
      title: person.name || '',
      url: `https://www.themoviedb.org/person/${person.id}`,
      person: {
        name: person.name || '',
        biography: cleanSnippet(person.biography, 500) || undefined,
        birthday: person.birthday || undefined,
        placeOfBirth: person.place_of_birth || undefined,
        knownForDepartment: person.known_for_department || undefined,
        topWorks,
      },
    };
  }

  const mediaType = matched.media_type;
  const targetSeason =
    mediaType === 'tv' && (options.episodeNumber || options.seasonNumber)
      ? Math.max(1, Math.floor(options.seasonNumber || 1))
      : undefined;
  const [details, seasonData] = await Promise.all([
    fetchTmdbJson<TmdbMediaDetails>(
      `/${mediaType}/${matched.id}`,
      apiKey,
      {
        append_to_response: 'credits',
      },
      tmdbLanguage,
    ),
    targetSeason
      ? fetchTmdbJson<TmdbSeasonResponse>(
          `/tv/${matched.id}/season/${targetSeason}`,
          apiKey,
          {},
          tmdbLanguage,
        )
      : null,
  ]);
  if (!details) return { configured: true };

  let episodeDetail: TmdbMediaSummary['episodeDetail'];
  let nearbyEpisodes: TmdbMediaSummary['nearbyEpisodes'];

  if (targetSeason && seasonData) {
    const episodes = seasonData.episodes || [];
    if (episodes.length > 0) {
      if (options.episodeNumber) {
        const ep = episodes.find(
          (e) => e.episode_number === options.episodeNumber,
        );
        if (ep) {
          episodeDetail = {
            seasonNumber: targetSeason,
            episodeNumber: ep.episode_number || options.episodeNumber,
            name: ep.name || `第${options.episodeNumber}集`,
            airDate: ep.air_date || undefined,
            overview: cleanSnippet(ep.overview, 400) || undefined,
            runtimeMinutes: ep.runtime || undefined,
          };
        }
        const idx = episodes.findIndex(
          (e) => e.episode_number === options.episodeNumber,
        );
        const start = Math.max(0, (idx >= 0 ? idx : 0) - 2);
        nearbyEpisodes = episodes.slice(start, start + 6).map((e) => ({
          episodeNumber: e.episode_number || 0,
          name: e.name || '',
          airDate: e.air_date || undefined,
        }));
      } else {
        nearbyEpisodes = episodes.slice(0, 8).map((e) => ({
          episodeNumber: e.episode_number || 0,
          name: e.name || '',
          airDate: e.air_date || undefined,
        }));
      }
    }
  }

  const directors = (details.credits?.crew || [])
    .filter((c) => c.job === 'Director' && c.name)
    .map((c) => c.name as string)
    .slice(0, 5);

  const cast = (details.credits?.cast || [])
    .filter((c) => Boolean(c.name))
    .slice(0, 12)
    .map((c) => ({
      name: c.name as string,
      character: c.character || undefined,
    }));

  const releaseDate = details.release_date || details.first_air_date || '';

  return {
    configured: true,
    id: details.id,
    mediaType,
    title: details.title || details.name || '',
    originalTitle: details.original_title || details.original_name || undefined,
    year: releaseDate.slice(0, 4) || undefined,
    url: `https://www.themoviedb.org/${mediaType}/${details.id}`,
    rating:
      typeof details.vote_average === 'number' && details.vote_average > 0
        ? Number(details.vote_average.toFixed(1))
        : null,
    voteCount: details.vote_count || undefined,
    overview: cleanSnippet(details.overview, 600) || undefined,
    genres: details.genres
      ?.map((g) => g.name)
      .filter((n): n is string => Boolean(n)),
    countries: details.production_countries
      ?.map((c) => c.name || c.iso_3166_1)
      .filter((n): n is string => Boolean(n)),
    runtimeMinutes:
      details.runtime || details.episode_run_time?.[0] || undefined,
    numberOfSeasons: details.number_of_seasons || undefined,
    numberOfEpisodes: details.number_of_episodes || undefined,
    status: details.status || undefined,
    directors,
    cast,
    ...(episodeDetail ? { episodeDetail } : {}),
    ...(nearbyEpisodes && nearbyEpisodes.length > 0 ? { nearbyEpisodes } : {}),
  };
}

/**
 * 聚合检索豆瓣（评分、简介、演职员、热门短评）与 TMDB（中文详情、角色表、分集简介、演员作品）。
 */
export function performMediaSearch(
  params: MediaSearchParams,
  signal?: AbortSignal,
): Promise<MediaSearchResponse> {
  return mediaSearchSignal.run(signal, () => performMediaSearchInner(params));
}

async function performMediaSearchInner(
  params: MediaSearchParams,
): Promise<MediaSearchResponse> {
  const rawQuery = (params.query || '').trim().slice(0, 120);
  const { variants, inferredYear } = normalizeMediaQuery(rawQuery, params.year);
  const doubanId =
    typeof params.doubanId === 'number' && params.doubanId > 0
      ? Math.floor(params.doubanId)
      : undefined;
  const includeComments = params.includeComments === true;

  if (!doubanId && variants.length === 0) {
    return {
      query: rawQuery,
      douban: null,
      tmdb: { configured: false },
      results: [],
      error: '缺少查询词 query 或 doubanId',
    };
  }

  const cacheKeyRaw = JSON.stringify({
    q: variants[0] || '',
    id: doubanId || 0,
    y: inferredYear || '',
    t: params.mediaType || 'auto',
    s: params.seasonNumber || 0,
    e: params.episodeNumber || 0,
    c: includeComments,
  });
  const cacheKey = `ai-agent-media-search-${aiCacheDigest(cacheKeyRaw)}`;

  try {
    const cached = (await db.getCache(cacheKey)) as MediaSearchResponse | null;
    if (cached && (cached.douban || cached.tmdb?.id)) {
      return { ...cached, cached: true };
    }
  } catch {
    // 忽略缓存读取异常
  }

  const [douban, tmdb] = await Promise.all([
    params.mediaType === 'person'
      ? Promise.resolve(null)
      : searchDoubanMedia(variants, {
          doubanId,
          year: inferredYear,
          mediaType: params.mediaType,
          includeComments,
        }),
    variants.length > 0
      ? searchTmdbMedia(variants, {
          year: inferredYear,
          mediaType: params.mediaType,
          seasonNumber: params.seasonNumber,
          episodeNumber: params.episodeNumber,
        })
      : Promise.resolve<TmdbMediaSummary>({ configured: false }),
  ]);

  const citations: WebSearchResultItem[] = [];
  if (douban?.url) {
    citations.push({
      title: `${douban.title}${douban.year ? ` (${douban.year})` : ''} - 豆瓣`,
      url: douban.url,
      snippet: douban.intro || '',
      source: 'douban',
    });
  }
  if (tmdb.url && tmdb.title) {
    citations.push({
      title: `${tmdb.title}${tmdb.year ? ` (${tmdb.year})` : ''} - TMDB`,
      url: tmdb.url,
      snippet: tmdb.overview || tmdb.person?.biography || '',
      source: 'tmdb',
    });
  }

  const response: MediaSearchResponse = {
    query: rawQuery || douban?.title || '',
    douban,
    tmdb,
    results: citations,
    ...(!douban && !tmdb.id
      ? { error: '未在豆瓣或 TMDB 找到匹配的影视/人物词条' }
      : {}),
  };

  if (douban || tmdb.id) {
    try {
      await db.setCache(cacheKey, response, MEDIA_CACHE_TTL_SECONDS);
    } catch {
      // 忽略缓存写入异常
    }
  }

  return response;
}
