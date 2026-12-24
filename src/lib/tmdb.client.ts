/* eslint-disable @typescript-eslint/no-explicit-any */

import { db } from '@/lib/db';

import { fetchTMDB, isTMDBEnabled } from './tmdb-fetch.server';

export { fetchTMDB, isTMDBEnabled };
export {
  buildTMDBTitleVariants,
  getTMDBHeroInfoByTitle,
  type TMDBHeroInfo,
} from './tmdb-hero.server';

// TMDB 服务端数据缓存 TTL（秒）
const TMDB_CACHE_EXPIRE = {
  actor_search: 6 * 60 * 60, // 演员搜索6小时
  movie_credits: 12 * 60 * 60, // 演员电影作品12小时
  tv_credits: 12 * 60 * 60, // 演员电视剧作品12小时
} as const;

function getCacheKey(type: string, params: Record<string, unknown>): string {
  const sortedParams = Object.keys(params)
    .filter((key) => params[key] !== undefined)
    .sort()
    .map(
      (key) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(String(params[key]))}`,
    )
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
const TMDB_IMAGE_BASE_URL = 'https://image.tmdb.org/t/p/w500';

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

      // 时间筛选（若指定年份区间，缺失年份的作品不绕过筛选）
      if (
        filterOptions.startYear !== undefined &&
        (!year || year < filterOptions.startYear)
      )
        return false;
      if (
        filterOptions.endYear !== undefined &&
        (!year || year > filterOptions.endYear)
      )
        return false;

      // 评分筛选
      if (
        filterOptions.minRating !== undefined &&
        rating < filterOptions.minRating
      )
        return false;
      if (
        filterOptions.maxRating !== undefined &&
        rating > filterOptions.maxRating
      )
        return false;

      // 人气筛选
      if (
        filterOptions.minPopularity !== undefined &&
        popularity < filterOptions.minPopularity
      )
        return false;
      if (
        filterOptions.maxPopularity !== undefined &&
        popularity > filterOptions.maxPopularity
      )
        return false;

      // 投票数筛选
      if (
        filterOptions.minVoteCount !== undefined &&
        voteCount < filterOptions.minVoteCount
      )
        return false;

      // 参演集数筛选（TV剧）
      if (
        filterOptions.minEpisodeCount !== undefined &&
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
