/* eslint-disable @typescript-eslint/no-explicit-any */

import { getConfig } from '@/lib/config';
import { db } from '@/lib/db';
import {
  managed,
  readPolicyCache,
  writePolicyCache,
} from '@/lib/deployment.server';

// TMDB 服务端数据缓存 TTL（秒）
const TMDB_CACHE_EXPIRE = {
  actor_search: 6 * 60 * 60, // 演员搜索6小时
  movie_credits: 12 * 60 * 60, // 演员电影作品12小时
  tv_credits: 12 * 60 * 60, // 演员电视剧作品12小时
} as const;

function getCacheKey(type: string, params: Record<string, unknown>): string {
  const sortedParams = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return `tmdb-${type}-${sortedParams}`;
}

async function getCache<T>(key: string): Promise<T | null> {
  try {
    return (await db.getCache(key)) as T | null;
  } catch {
    return null;
  }
}

async function setCache(
  key: string,
  data: unknown,
  expireSeconds: number,
): Promise<void> {
  try {
    await db.setCache(key, data, expireSeconds);
  } catch {
    // 缓存写入失败不影响主流程
  }
}

// TMDB API 配置
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE_URL = 'https://image.tmdb.org/t/p/w500';
const TMDB_BACKDROP_BASE_URL = 'https://image.tmdb.org/t/p/w1280';
// TMDB 上游请求超时（毫秒）
const TMDB_FETCH_TIMEOUT_MS = 6000;

// TMDB API 响应类型
interface TMDBPerson {
  id: number;
  name: string;
  profile_path: string | null;
  known_for_department: string;
  popularity: number;
}

interface TMDBPersonSearchResponse {
  page: number;
  results: TMDBPerson[];
  total_pages: number;
  total_results: number;
}

interface TMDBMovieCredit {
  id: number;
  title: string;
  poster_path: string | null;
  release_date: string;
  vote_average: number;
  character?: string;
  job?: string;
}

interface TMDBTVCredit {
  id: number;
  name: string;
  poster_path: string | null;
  first_air_date: string;
  vote_average: number;
  character?: string;
  job?: string;
}

interface TMDBMovieCreditsResponse {
  id: number;
  cast: TMDBMovieCredit[];
  crew: TMDBMovieCredit[];
}

interface TMDBTVCreditsResponse {
  id: number;
  cast: TMDBTVCredit[];
  crew: TMDBTVCredit[];
}

// 统一的返回格式，兼容现有的 DoubanItem
export interface TMDBResult {
  code: number;
  message: string;
  list: Array<{
    id: string;
    title: string;
    poster: string;
    rate: string;
    year: string;
    popularity?: number;
    vote_count?: number;
    genre_ids?: number[];
    character?: string;
    episode_count?: number;
    original_language?: string;
  }>;
  total?: number;
  source: 'tmdb';
}

// TMDB筛选排序参数
export interface TMDBFilterOptions {
  // 时间筛选
  startYear?: number;
  endYear?: number;

  // 评分筛选
  minRating?: number;
  maxRating?: number;

  // 人气筛选
  minPopularity?: number;
  maxPopularity?: number;

  // 投票数筛选
  minVoteCount?: number;

  // 类型筛选（TMDB类型ID）
  genreIds?: number[];

  // 语言筛选
  languages?: string[];

  // 参演集数筛选（TV剧用）
  minEpisodeCount?: number;

  // 只显示有评分的
  onlyRated?: boolean;

  // 排序方式
  sortBy?:
    | 'rating'
    | 'date'
    | 'popularity'
    | 'vote_count'
    | 'title'
    | 'episode_count';
  sortOrder?: 'asc' | 'desc';

  // 结果限制
  limit?: number;
}

/**
 * 检查TMDB是否已配置并启用
 */
export async function isTMDBEnabled(): Promise<boolean> {
  const config = await getConfig();
  return !!(
    config.SiteConfig.EnableTMDBActorSearch && config.SiteConfig.TMDBApiKey
  );
}

/**
 * 调用TMDB API的通用函数
 */
async function fetchTMDB<T>(
  endpoint: string,
  params: Record<string, string> = {},
): Promise<T> {
  const config = await getConfig();

  if (!config.SiteConfig.TMDBApiKey) {
    throw new Error('TMDB API Key 未配置');
  }

  const apiKey = config.SiteConfig.TMDBApiKey;
  // v4 Read Access Token（JWT，eyJ 开头）走 Bearer 头；v3 key 走 api_key 参数
  const useBearer = apiKey.startsWith('eyJ');

  const url = new URL(`${TMDB_BASE_URL}${endpoint}`);
  if (!useBearer) {
    url.searchParams.append('api_key', apiKey);
  }
  url.searchParams.append(
    'language',
    config.SiteConfig.TMDBLanguage || 'zh-CN',
  );

  // 添加其他参数
  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.append(key, value);
  });

  const response = await fetch(url.toString(), {
    headers: {
      Accept: 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...(useBearer ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    // 超时兜底：源站并发有限，TMDB 不通时不能让请求长期占用连接
    signal: AbortSignal.timeout(TMDB_FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`TMDB API错误: ${response.status} ${response.statusText}`);
  }

  return await response.json();
}

/**
 * 搜索演员
 */
export async function searchTMDBPerson(
  query: string,
  page = 1,
): Promise<TMDBPersonSearchResponse> {
  // 检查缓存
  const cacheKey = getCacheKey('person_search', { query: query.trim(), page });
  const cached = await getCache<TMDBPersonSearchResponse>(cacheKey);
  if (cached) {
    return cached;
  }

  const result = await fetchTMDB<TMDBPersonSearchResponse>('/search/person', {
    query: query.trim(),
    page: page.toString(),
  });

  // 保存到缓存
  await setCache(cacheKey, result, TMDB_CACHE_EXPIRE.actor_search);

  return result;
}

/**
 * 获取演员的电影作品
 */
export async function getTMDBPersonMovies(
  personId: number,
): Promise<TMDBMovieCreditsResponse> {
  // 检查缓存
  const cacheKey = getCacheKey('movie_credits', { personId });
  const cached = await getCache<TMDBMovieCreditsResponse>(cacheKey);
  if (cached) {
    return cached;
  }

  const result = await fetchTMDB<TMDBMovieCreditsResponse>(
    `/person/${personId}/movie_credits`,
  );

  // 保存到缓存
  await setCache(cacheKey, result, TMDB_CACHE_EXPIRE.movie_credits);

  return result;
}

/**
 * 获取演员的电视剧作品
 */
export async function getTMDBPersonTVShows(
  personId: number,
): Promise<TMDBTVCreditsResponse> {
  // 检查缓存
  const cacheKey = getCacheKey('tv_credits', { personId });
  const cached = await getCache<TMDBTVCreditsResponse>(cacheKey);
  if (cached) {
    return cached;
  }

  const result = await fetchTMDB<TMDBTVCreditsResponse>(
    `/person/${personId}/tv_credits`,
  );

  // 保存到缓存
  await setCache(cacheKey, result, TMDB_CACHE_EXPIRE.tv_credits);

  return result;
}

/**
 * 按演员名字搜索相关作品（主要功能）
 */
export async function searchTMDBActorWorks(
  actorName: string,
  type: 'movie' | 'tv' = 'movie',
  filterOptions: TMDBFilterOptions = {},
): Promise<TMDBResult> {
  try {
    // 检查是否启用
    if (!(await isTMDBEnabled())) {
      return {
        code: 500,
        message: 'TMDB演员搜索功能未启用或API Key未配置',
        list: [],
        source: 'tmdb',
      } as TMDBResult;
    }

    // 检查缓存 - 为整个搜索结果缓存
    const cacheKey = getCacheKey('actor_works', {
      actorName,
      type,
      ...filterOptions,
    });

    const cached = await getCache<TMDBResult>(cacheKey);
    if (cached) {
      return cached;
    }

    // 1. 先搜索演员
    const personSearch = await searchTMDBPerson(actorName);

    if (personSearch.results.length === 0) {
      const result: TMDBResult = {
        code: 200,
        message: '未找到相关演员',
        list: [],
        total: 0,
        source: 'tmdb',
      };
      // 缓存空结果，避免重复请求
      await setCache(cacheKey, result, TMDB_CACHE_EXPIRE.actor_search);
      return result;
    }

    // 2. 取最知名的演员（按人气排序）
    const person = personSearch.results.sort(
      (a, b) => (b.popularity || 0) - (a.popularity || 0),
    )[0];

    // 3. 获取该演员的作品
    let works: any[] = [];
    if (type === 'movie') {
      const movieCredits = await getTMDBPersonMovies(person.id);
      works = movieCredits.cast; // 主要关注演员作品，不是幕后工作
    } else {
      const tvCredits = await getTMDBPersonTVShows(person.id);
      works = tvCredits.cast;
    }

    // 4. 应用筛选条件
    let filteredWorks = works.filter((work: any) => {
      const releaseDate = work.release_date || work.first_air_date || '';
      const year = releaseDate ? new Date(releaseDate).getFullYear() : 0;
      const rating = work.vote_average || 0;
      const popularity = work.popularity || 0;
      const voteCount = work.vote_count || 0;
      const episodeCount = work.episode_count || 0;
      const language = work.original_language || '';
      const genreIds = work.genre_ids || [];

      // 时间筛选
      if (filterOptions.startYear && year && year < filterOptions.startYear)
        return false;
      if (filterOptions.endYear && year && year > filterOptions.endYear)
        return false;

      // 评分筛选
      if (filterOptions.minRating && rating < filterOptions.minRating)
        return false;
      if (filterOptions.maxRating && rating > filterOptions.maxRating)
        return false;

      // 人气筛选
      if (
        filterOptions.minPopularity &&
        popularity < filterOptions.minPopularity
      )
        return false;
      if (
        filterOptions.maxPopularity &&
        popularity > filterOptions.maxPopularity
      )
        return false;

      // 投票数筛选
      if (filterOptions.minVoteCount && voteCount < filterOptions.minVoteCount)
        return false;

      // 参演集数筛选（TV剧）
      if (
        filterOptions.minEpisodeCount &&
        type === 'tv' &&
        episodeCount < filterOptions.minEpisodeCount
      )
        return false;

      // 只显示有评分的
      if (filterOptions.onlyRated && rating === 0) return false;

      // 类型筛选
      if (filterOptions.genreIds && filterOptions.genreIds.length > 0) {
        const hasMatchingGenre = filterOptions.genreIds.some((id) =>
          genreIds.includes(id),
        );
        if (!hasMatchingGenre) return false;
      }

      // 语言筛选
      if (filterOptions.languages && filterOptions.languages.length > 0) {
        if (!filterOptions.languages.includes(language)) return false;
      }

      return true;
    });

    // 5. 排序
    const sortBy = filterOptions.sortBy || 'date';
    const sortOrder = filterOptions.sortOrder || 'desc';
    const orderMultiplier = sortOrder === 'asc' ? -1 : 1;

    filteredWorks.sort((a: any, b: any) => {
      let compareValue = 0;

      switch (sortBy) {
        case 'rating':
          compareValue =
            ((b.vote_average || 0) - (a.vote_average || 0)) * orderMultiplier;
          break;
        case 'date': {
          const dateA = new Date(
            a.release_date || a.first_air_date || '1900-01-01',
          );
          const dateB = new Date(
            b.release_date || b.first_air_date || '1900-01-01',
          );
          compareValue = (dateB.getTime() - dateA.getTime()) * orderMultiplier;
          break;
        }
        case 'popularity':
          compareValue =
            ((b.popularity || 0) - (a.popularity || 0)) * orderMultiplier;
          break;
        case 'vote_count':
          compareValue =
            ((b.vote_count || 0) - (a.vote_count || 0)) * orderMultiplier;
          break;
        case 'title': {
          const titleA = (a.title || a.name || '').toLowerCase();
          const titleB = (b.title || b.name || '').toLowerCase();
          compareValue = titleA.localeCompare(titleB) * orderMultiplier;
          break;
        }
        case 'episode_count':
          if (type === 'tv') {
            compareValue =
              ((b.episode_count || 0) - (a.episode_count || 0)) *
              orderMultiplier;
          }
          break;
      }

      // 如果主要排序字段相同，使用次要排序（评分 + 时间）
      if (compareValue === 0 && sortBy !== 'rating') {
        const ratingDiff = (b.vote_average || 0) - (a.vote_average || 0);
        if (ratingDiff !== 0) return ratingDiff;

        const dateA = new Date(
          a.release_date || a.first_air_date || '1900-01-01',
        );
        const dateB = new Date(
          b.release_date || b.first_air_date || '1900-01-01',
        );
        compareValue = dateB.getTime() - dateA.getTime();
      }

      return compareValue;
    });

    // 6. 应用结果限制
    if (filterOptions.limit && filterOptions.limit > 0) {
      filteredWorks = filteredWorks.slice(0, filterOptions.limit);
    }

    // 7. 转换为统一格式
    const list = filteredWorks
      .map((work: any) => {
        const releaseDate = work.release_date || work.first_air_date || '';
        const year = releaseDate
          ? new Date(releaseDate).getFullYear().toString()
          : '';

        return {
          id: work.id.toString(),
          title: work.title || work.name || '',
          poster: work.poster_path
            ? `${TMDB_IMAGE_BASE_URL}${work.poster_path}`
            : '',
          rate: work.vote_average ? work.vote_average.toFixed(1) : '',
          year: year,
          popularity: work.popularity,
          vote_count: work.vote_count,
          genre_ids: work.genre_ids,
          character: work.character,
          episode_count: work.episode_count,
          original_language: work.original_language,
        };
      })
      .filter((work) => work.title); // 过滤掉没有标题的

    const result: TMDBResult = {
      code: 200,
      message: '获取成功',
      list: list,
      total: list.length,
      source: 'tmdb',
    };

    // 保存到缓存
    await setCache(cacheKey, result, TMDB_CACHE_EXPIRE.actor_search);

    return result;
  } catch (error) {
    console.error(`[TMDB演员搜索] 搜索失败:`, error);
    return {
      code: 500,
      message: `搜索失败: ${(error as Error).message}`,
      list: [],
      source: 'tmdb',
    } as TMDBResult;
  }
}

interface TMDBMultiSearchResult {
  id: number;
  media_type: 'movie' | 'tv' | 'person';
  title?: string;
  name?: string;
  backdrop_path: string | null;
  poster_path: string | null;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  popularity?: number;
}

interface TMDBMultiSearchResponse {
  page: number;
  results: TMDBMultiSearchResult[];
  total_results: number;
}

interface TMDBGenre {
  id: number;
  name: string;
}

interface TMDBCreditsPerson {
  name: string;
  job?: string;
  profile_path?: string | null;
}

interface TMDBImageAsset {
  file_path: string;
  width?: number;
  height?: number;
  aspect_ratio?: number;
  vote_average?: number;
  iso_639_1?: string | null;
}

interface TMDBDetailsResponse {
  backdrop_path?: string | null;
  overview?: string;
  tagline?: string;
  genres?: TMDBGenre[];
  created_by?: TMDBCreditsPerson[];
  credits?: {
    cast?: TMDBCreditsPerson[];
    crew?: TMDBCreditsPerson[];
  };
  images?: {
    backdrops?: TMDBImageAsset[];
  };
}

interface TMDBSeasonResponse {
  episodes?: Array<{
    still_path?: string | null;
  }>;
}

/** Banner 增强信息（中文，来自 TMDB 或豆瓣剧照兜底） */
export interface TMDBHeroInfo {
  /** w1280 横图 URL（或豆瓣剧照代理 URL；空串表示仅有元数据无横图） */
  backdrop: string;
  /** 剧情简介 */
  overview: string;
  /** 宣传语 */
  tagline?: string;
  /** 类型名称（本地化） */
  genres: string[];
  /** 主演（前 5 位） */
  cast: string[];
  /** 导演（电影）或主创（剧集） */
  director?: string;
}

/** 查不到横图时写入缓存的哨兵值，避免每次首屏都重复打上游 */
const HERO_INFO_MISS_SENTINEL = '';
const HERO_INFO_CACHE_TTL = 24 * 60 * 60; // 24 小时

const TITLE_NOISE_PATTERNS = [
  /[（(【[][^）)\]】]{1,24}[）)\]】]/g,
  /(?:第[0-9一二三四五六七八九十百]+[季部辑期]|Season\s*\d+|S\d{1,2})/gi,
  /(?:国语版?|粤语版?|日语版?|韩语版?|英语版?|双语版?|中文字幕|中英双字|中字|特效字幕|未删减版?|完整版|导演剪辑版|加长版|修复版|重映版|剧场版|抢先版|超清|高清|蓝光|标清|4K|1080P|720P|HDR|BD|HD|TC|TS)(?=\s|$|[·\-_/])/gi,
  /\s+(?:19|20)\d{2}$/g,
];

/**
 * 生成用于 TMDB 搜索的标题候选变体：原名优先，其次去除季数/清晰度/括号等资源站常见后缀，
 * 最后尝试冒号前的核心主标题，显著提升 CMS 源片名的命中率。
 */
export function buildTMDBTitleVariants(title: string): string[] {
  const original = title.trim();
  if (!original) return [];

  const variants: string[] = [original];
  const seen = new Set<string>([original]);
  const pushVariant = (candidate: string) => {
    const cleaned = candidate
      .replace(/[\s·\-_/]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 2 && !seen.has(cleaned)) {
      seen.add(cleaned);
      variants.push(cleaned);
    }
  };

  let stripped = original;
  for (const pattern of TITLE_NOISE_PATTERNS) {
    stripped = stripped.replace(pattern, ' ');
  }
  pushVariant(stripped);

  const mainPart = stripped.split(/[：:]/)[0] || '';
  if (mainPart !== stripped) {
    pushVariant(mainPart);
  }

  return variants.slice(0, 3);
}

function pickBestTMDBCandidate(
  results: TMDBMultiSearchResult[],
  queryTitle: string,
  year?: string,
): TMDBMultiSearchResult | undefined {
  const mediaItems = results.filter((item) => item.media_type !== 'person');
  if (mediaItems.length === 0) return undefined;

  const isExactTitle = (item: TMDBMultiSearchResult) =>
    (item.title || item.name || '').trim() === queryTitle;
  const isSameYear = (item: TMDBMultiSearchResult) => {
    if (!year) return true;
    const releaseYear = (item.release_date || item.first_air_date || '').slice(
      0,
      4,
    );
    return releaseYear === year;
  };

  const withBackdrop = mediaItems.filter((item) => Boolean(item.backdrop_path));
  const pickFrom = (pool: TMDBMultiSearchResult[]) =>
    pool.find((item) => isExactTitle(item) && isSameYear(item)) ??
    pool.find((item) => isExactTitle(item)) ??
    [...pool].sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];

  // 优先有主横图的精准匹配，其次允许无主横图的精准匹配（后续查 images/still_path 兜底）
  return (
    withBackdrop.find((item) => isExactTitle(item) && isSameYear(item)) ??
    mediaItems.find((item) => isExactTitle(item) && isSameYear(item)) ??
    withBackdrop.find((item) => isExactTitle(item)) ??
    mediaItems.find((item) => isExactTitle(item)) ??
    pickFrom(withBackdrop) ??
    pickFrom(mediaItems)
  );
}

function pickBestImageBackdrop(images?: TMDBImageAsset[]): string | null {
  if (!Array.isArray(images) || images.length === 0) return null;
  const horizontal = images.filter(
    (img) =>
      img?.file_path &&
      ((img.width && img.height && img.width > img.height) ||
        (img.aspect_ratio && img.aspect_ratio >= 1.2) ||
        (!img.width && !img.height)),
  );
  const pool = horizontal.length > 0 ? horizontal : images;
  const sorted = [...pool].sort((a, b) => {
    // 优先无文字横图（null），其次中文/英文，再按评分与宽度排序
    const langRank = (lang?: string | null) =>
      lang === null ? 0 : lang === 'zh' ? 1 : lang === 'en' ? 2 : 3;
    const rankDiff = langRank(a.iso_639_1) - langRank(b.iso_639_1);
    if (rankDiff !== 0) return rankDiff;
    return (
      (b.vote_average || 0) - (a.vote_average || 0) ||
      (b.width || 0) - (a.width || 0)
    );
  });
  return sorted[0]?.file_path || null;
}

/**
 * 按标题搜索 TMDB，返回首页 Banner 所需的横图与增强信息：
 * 1. 支持片名清洗变体二次检索（去季数/画质/括号备注）；
 * 2. 主 backdrop_path 缺失时，自动降级取 images.backdrops（无字/英文横图）与剧集首集 16:9 still_path；
 * 3. 缓存走 db（24h），瞬时失败不落缓存以便重试。
 */
export async function getTMDBHeroInfoByTitle(
  title: string,
  year?: string,
): Promise<TMDBHeroInfo | null> {
  const trimmed = title.trim();
  if (!trimmed) return null;

  // 升级 v2 键前缀：使旧逻辑写入的 24h miss 缓存立即生效新策略
  const cacheKey = `tmdb-hero_info_v2:${trimmed}${year ? `|${year}` : ''}`;

  try {
    const cached = managed()
      ? await readPolicyCache<TMDBHeroInfo | typeof HERO_INFO_MISS_SENTINEL>(
          'metadata',
          cacheKey,
        )
      : await db.getCache(cacheKey);
    if (cached !== null && cached !== undefined) {
      return cached === HERO_INFO_MISS_SENTINEL ? null : cached;
    }
  } catch (cacheError) {
    console.warn('[TMDB横图] 缓存读取失败:', cacheError);
  }

  const variants = buildTMDBTitleVariants(trimmed);
  let matched: TMDBMultiSearchResult | undefined;

  for (const variant of variants) {
    const data = await fetchTMDB<TMDBMultiSearchResponse>('/search/multi', {
      query: variant,
      include_adult: 'false',
      page: '1',
    });
    matched = pickBestTMDBCandidate(data.results || [], variant, year);
    if (matched) break;
  }

  if (!matched) {
    try {
      if (!managed())
        await db.setCache(
          cacheKey,
          HERO_INFO_MISS_SENTINEL,
          HERO_INFO_CACHE_TTL,
        );
    } catch (cacheError) {
      console.warn('[TMDB横图] miss 缓存写入失败:', cacheError);
    }
    return null;
  }

  // 详情 + 主演/导演 + 多语言横图合并为一次请求
  const details = await fetchTMDB<TMDBDetailsResponse>(
    `/${matched.media_type}/${matched.id}`,
    {
      append_to_response: 'credits,images',
      include_image_language: 'zh,en,null',
    },
  );

  let backdropPath: string | null =
    matched.backdrop_path ||
    details.backdrop_path ||
    pickBestImageBackdrop(details.images?.backdrops);

  // 剧集仍无横图时，兜底取第 1 季首个有 still_path 的 16:9 分集剧照
  if (!backdropPath && matched.media_type === 'tv') {
    try {
      const season = await fetchTMDB<TMDBSeasonResponse>(
        `/tv/${matched.id}/season/1`,
      );
      const still = (season.episodes || []).find(
        (ep) => ep?.still_path,
      )?.still_path;
      if (still) {
        backdropPath = still;
      }
    } catch {
      // 分集剧照兜底失败静默忽略
    }
  }

  const directors = (details.credits?.crew || [])
    .filter((person) => person.job === 'Director')
    .map((person) => person.name);
  const creators = (details.created_by || []).map((person) => person.name);
  const director = Array.from(new Set(directors.concat(creators)))
    .slice(0, 2)
    .join(' / ');

  const info: TMDBHeroInfo = {
    backdrop: backdropPath ? `${TMDB_BACKDROP_BASE_URL}${backdropPath}` : '',
    overview: details.overview || matched.overview || '',
    tagline: details.tagline || undefined,
    genres: (details.genres || []).slice(0, 3).map((genre) => genre.name),
    cast: (details.credits?.cast || [])
      .slice(0, 5)
      .map((person) => person.name)
      .filter(Boolean),
    director: director || undefined,
  };

  // 既无横图也无有效简介时按 miss 处理
  if (!info.backdrop && !info.overview && info.cast.length === 0) {
    try {
      if (!managed())
        await db.setCache(
          cacheKey,
          HERO_INFO_MISS_SENTINEL,
          HERO_INFO_CACHE_TTL,
        );
    } catch (cacheError) {
      console.warn('[TMDB横图] miss 缓存写入失败:', cacheError);
    }
    return null;
  }

  try {
    if (managed()) await writePolicyCache('metadata', cacheKey, info);
    else await db.setCache(cacheKey, info, HERO_INFO_CACHE_TTL);
  } catch (cacheError) {
    console.warn('[TMDB横图] 缓存写入失败:', cacheError);
  }

  return info;
}
