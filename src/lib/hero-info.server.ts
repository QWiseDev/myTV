import { getDoubanBackdropByTitle } from '@/lib/douban-backdrop.server';
import {
  type TMDBHeroInfo,
  getTMDBHeroInfoByTitle,
  isTMDBEnabled,
} from '@/lib/tmdb.client';

/**
 * 统一解析首页 Banner 增强信息（双源级联）：
 * 1. 若 TMDB 已启用，优先查 TMDB（含片名清洗变体 + 无字横图 + 剧集分集剧照）；
 * 2. 若 TMDB 未启用、未命中、或命中了元数据但无横图，降级查豆瓣横版高清剧照补齐 backdrop。
 */
export async function resolveHeroInfoByTitle(
  title: string,
  year?: string,
  doubanId?: number,
): Promise<TMDBHeroInfo | null> {
  const trimmed = title.trim();
  if (!trimmed) return null;

  let tmdbInfo: TMDBHeroInfo | null = null;
  try {
    if (await isTMDBEnabled()) {
      tmdbInfo = await getTMDBHeroInfoByTitle(trimmed, year || undefined);
    }
  } catch (error) {
    console.warn(`[Banner增强] TMDB 查询失败 (${trimmed}):`, error);
  }

  if (tmdbInfo?.backdrop) {
    return tmdbInfo;
  }

  // 二级兜底：豆瓣横版剧照（专补国产剧/综艺/TMDB 未启用场景）
  try {
    const doubanBackdrop = await getDoubanBackdropByTitle(
      trimmed,
      year || undefined,
      doubanId,
    );
    if (doubanBackdrop) {
      return {
        backdrop: doubanBackdrop,
        overview: tmdbInfo?.overview || '',
        tagline: tmdbInfo?.tagline,
        genres: tmdbInfo?.genres || [],
        cast: tmdbInfo?.cast || [],
        director: tmdbInfo?.director,
      };
    }
  } catch (error) {
    console.warn(`[Banner增强] 豆瓣剧照兜底失败 (${trimmed}):`, error);
  }

  return tmdbInfo;
}
