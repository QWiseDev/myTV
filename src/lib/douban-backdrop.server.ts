import { db } from '@/lib/db';
import {
  managed,
  readPolicyCache,
  writePolicyCache,
} from '@/lib/deployment.server';

import { fetchDoubanWithVerification } from './douban-anti-crawler';
import { buildTMDBTitleVariants } from './tmdb.client';

const REXAR_API_BASE = 'https://m.douban.com/rexxar/api/v2';
const DOUBAN_SUGGEST_URL = 'https://movie.douban.com/j/subject_suggest';

const REXAR_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://movie.douban.com/explore',
  Origin: 'https://movie.douban.com',
};

const BACKDROP_CACHE_TTL_SECONDS = 24 * 60 * 60;
const BACKDROP_MISS_SENTINEL = '';
const FETCH_TIMEOUT_MS = 5000;

interface DoubanSuggestItem {
  id?: string;
  title?: string;
  year?: string;
  type?: string;
}

interface DoubanPhotoVariant {
  url?: string;
  width?: number;
  height?: number;
}

interface DoubanPhotoItem {
  image?: {
    large?: DoubanPhotoVariant;
    normal?: DoubanPhotoVariant;
  };
}

interface DoubanPhotosResponse {
  photos?: DoubanPhotoItem[];
}

function toProxiedDoubanUrl(rawUrl: string): string {
  return `/api/image-proxy?url=${encodeURIComponent(rawUrl)}`;
}

async function resolveDoubanSubjectIdByTitle(
  title: string,
  year?: string,
): Promise<{ id: number | null; definite: boolean }> {
  const variants = buildTMDBTitleVariants(title);
  let sawDefiniteResponse = false;
  for (const variant of variants) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchDoubanWithVerification(
        `${DOUBAN_SUGGEST_URL}?q=${encodeURIComponent(variant)}`,
        {
          signal: controller.signal,
          headers: {
            Accept: 'application/json, text/plain, */*',
            Referer: 'https://movie.douban.com/',
          },
        },
      );
      clearTimeout(timeoutId);
      if (!response.ok) continue;

      const list = (await response.json()) as DoubanSuggestItem[] | null;
      if (!Array.isArray(list)) continue;
      sawDefiniteResponse = true;
      if (list.length === 0) continue;

      const mediaOnly = list.filter(
        (item) =>
          item?.id &&
          /^\d+$/.test(item.id) &&
          (item.type === 'movie' || item.type === 'tv' || !item.type),
      );
      if (mediaOnly.length === 0) continue;

      const normalizedYear = (year || '').trim();
      const matched =
        mediaOnly.find(
          (item) =>
            item.title?.trim() === variant &&
            (!normalizedYear || item.year?.trim() === normalizedYear),
        ) ??
        mediaOnly.find((item) => item.title?.trim() === variant) ??
        (normalizedYear
          ? mediaOnly.find((item) => item.year?.trim() === normalizedYear)
          : undefined) ??
        mediaOnly[0];

      if (matched?.id) {
        return { id: Number(matched.id), definite: true };
      }
    } catch {
      clearTimeout(timeoutId);
      continue;
    }
  }
  return { id: null, definite: sawDefiniteResponse };
}

/**
 * 从豆瓣剧照列表挑选最适合首页 Banner 的横版高清剧照（优先 16:9 且分辨率高）。
 */
export function pickBestHorizontalDoubanPhoto(
  photos: DoubanPhotoItem[],
): string | null {
  const candidates: Array<{ url: string; score: number }> = [];

  for (const photo of photos) {
    const variant = photo?.image?.large || photo?.image?.normal;
    const url = variant?.url;
    if (!url || !url.startsWith('http')) continue;
    const width = variant.width || 0;
    const height = variant.height || 0;
    if (width <= 0 || height <= 0) continue;
    const ratio = width / height;
    // 严格筛选横图，避免把竖版海报拉扁或裁切过度
    if (ratio < 1.3 || width < 500) continue;
    const ratioPenalty = Math.abs(ratio - 16 / 9) * 400;
    candidates.push({
      url,
      score: Math.min(width, 1920) - ratioPenalty,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.url || null;
}

async function fetchDoubanHorizontalPhoto(
  doubanId: number,
): Promise<{ url: string | null; definite: boolean }> {
  let sawDefiniteResponse = false;

  for (const kind of ['movie', 'tv'] as const) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchDoubanWithVerification(
        `${REXAR_API_BASE}/${kind}/${doubanId}/photos?count=12&type=S`,
        {
          signal: controller.signal,
          headers: REXAR_HEADERS,
        },
      );
      clearTimeout(timeoutId);

      if (response.status >= 300 && response.status < 400) {
        continue;
      }
      sawDefiniteResponse = true;
      if (!response.ok) continue;

      const data = (await response.json()) as DoubanPhotosResponse | null;
      const best = pickBestHorizontalDoubanPhoto(data?.photos || []);
      if (best) {
        return { url: toProxiedDoubanUrl(best), definite: true };
      }
      return { url: null, definite: true };
    } catch {
      clearTimeout(timeoutId);
      continue;
    }
  }

  return { url: null, definite: sawDefiniteResponse };
}

/**
 * 豆瓣横版剧照兜底（专补 TMDB 未收录或无横图的国产剧、综艺与院线片）：
 * 命中或确定性无图缓存 24h，瞬时失败不落缓存。
 */
export async function getDoubanBackdropByTitle(
  title: string,
  year?: string,
  doubanId?: number,
): Promise<string | null> {
  const trimmed = title.trim();
  if (!trimmed && !doubanId) return null;

  const cacheKey =
    doubanId && doubanId > 0
      ? `douban-hero-backdrop_v1:id:${doubanId}`
      : `douban-hero-backdrop_v1:${trimmed}${year ? `|${year}` : ''}`;

  try {
    const cached = managed()
      ? await readPolicyCache<string>('metadata', cacheKey)
      : await db.getCache(cacheKey);
    if (cached !== null && cached !== undefined) {
      return cached === BACKDROP_MISS_SENTINEL ? null : String(cached);
    }
  } catch (cacheErr) {
    console.warn('[豆瓣剧照] 缓存读取失败:', cacheErr);
  }

  // 两分支全覆盖，无需初始化
  let resolvedId: number | null;
  let resolvedDefinite = true;
  if (doubanId && doubanId > 0) {
    resolvedId = doubanId;
  } else {
    const lookup = await resolveDoubanSubjectIdByTitle(trimmed, year);
    resolvedId = lookup.id;
    resolvedDefinite = lookup.definite;
  }

  if (!resolvedId) {
    if (resolvedDefinite && !managed()) {
      try {
        await db.setCache(
          cacheKey,
          BACKDROP_MISS_SENTINEL,
          BACKDROP_CACHE_TTL_SECONDS,
        );
      } catch {
        // 忽略缓存写入异常
      }
    }
    return null;
  }

  const { url, definite } = await fetchDoubanHorizontalPhoto(resolvedId);
  if (managed()) {
    if (url) await writePolicyCache('metadata', cacheKey, url);
  } else if (definite) {
    try {
      await db.setCache(
        cacheKey,
        url ?? BACKDROP_MISS_SENTINEL,
        BACKDROP_CACHE_TTL_SECONDS,
      );
    } catch (cacheErr) {
      console.warn('[豆瓣剧照] 缓存写入失败:', cacheErr);
    }
  }

  return url;
}
