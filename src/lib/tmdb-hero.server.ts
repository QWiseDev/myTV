import { db } from '@/lib/db';
import {
  managed,
  readPolicyCache,
  writePolicyCache,
} from '@/lib/deployment.server';

import { fetchTMDB } from './tmdb-fetch.server';

const TMDB_BACKDROP_BASE_URL = 'https://image.tmdb.org/t/p/w1280';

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

async function writeHeroCache(
  cacheKey: string,
  value: TMDBHeroInfo | typeof HERO_INFO_MISS_SENTINEL,
): Promise<void> {
  try {
    if (managed()) await writePolicyCache('metadata', cacheKey, value);
    else await db.setCache(cacheKey, value, HERO_INFO_CACHE_TTL);
  } catch (cacheError) {
    console.warn('[TMDB横图] 缓存写入失败:', cacheError);
  }
}

/**
 * 按标题搜索 TMDB，返回首页 Banner 所需的横图与增强信息：
 * 1. 支持片名清洗变体二次检索（去季数/画质/括号备注）；
 * 2. 主 backdrop_path 缺失时，自动降级取 images.backdrops（无字/英文横图）与剧集首集 16:9 still_path；
 * 3. 缓存走 db（24h），托管模式与非托管模式均缓存 miss 避免查不到的片名反复击穿上游。
 */
export async function getTMDBHeroInfoByTitle(
  title: string,
  year?: string,
): Promise<TMDBHeroInfo | null> {
  const trimmed = title.trim();
  if (!trimmed) return null;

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
    await writeHeroCache(cacheKey, HERO_INFO_MISS_SENTINEL);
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
    await writeHeroCache(cacheKey, HERO_INFO_MISS_SENTINEL);
    return null;
  }

  await writeHeroCache(cacheKey, info);
  return info;
}
