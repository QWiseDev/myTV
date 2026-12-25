import type { ToolExecutionTrace } from '@/lib/ai-agent/types';

export interface SiteSearchVideoCard {
  title: string;
  year?: string;
  poster?: string;
  actors?: string;
  director?: string;
  desc?: string;
  category?: string;
  sourceName?: string;
  episodesCount?: number;
  remarks?: string;
  rating?: string;
  playPath: string;
}

export function formatActorsLabel(raw?: string): string {
  if (!raw) return '';
  return raw
    .split(/[,，、/]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4)
    .join(' / ');
}

/** 对同一片名的多次 search_media_info 轨迹按字段非破坏性合并，避免空字段覆盖已有评分/演员/简介 */
export function collectMediaEnrichmentMap(
  traces: ToolExecutionTrace[] | undefined,
): Map<string, { rating?: string; actors?: string; intro?: string }> {
  const map = new Map<
    string,
    { rating?: string; actors?: string; intro?: string }
  >();
  if (!traces) return map;

  for (const trace of traces) {
    if (
      trace.name !== 'search_media_info' ||
      trace.status !== 'success' ||
      !trace.result ||
      typeof trace.result !== 'object'
    ) {
      continue;
    }
    const res = trace.result as {
      douban?: {
        title?: string;
        rating?: number | null;
        intro?: string;
        actors?: Array<{ name?: string }>;
      } | null;
      tmdb?: {
        title?: string;
        rating?: number | null;
        overview?: string;
        cast?: Array<{ name?: string }>;
      };
    };

    const title = (res.douban?.title || res.tmdb?.title || '').trim();
    if (!title) continue;

    const ratingNum = res.douban?.rating ?? res.tmdb?.rating;
    const rating =
      typeof ratingNum === 'number' && ratingNum > 0
        ? ratingNum.toFixed(1)
        : undefined;
    const actorsList =
      res.douban?.actors?.map((a) => a.name).filter(Boolean) ||
      res.tmdb?.cast?.map((c) => c.name).filter(Boolean) ||
      [];
    const actors = actorsList.slice(0, 4).join(' / ') || undefined;
    const intro = res.douban?.intro || res.tmdb?.overview || undefined;

    const prev = map.get(title);
    map.set(title, {
      rating: rating ?? prev?.rating,
      actors: actors ?? prev?.actors,
      intro: intro ?? prev?.intro,
    });
  }

  return map;
}

export function extractSiteVideoCards(
  traces: ToolExecutionTrace[] | undefined,
): SiteSearchVideoCard[] {
  if (!traces || traces.length === 0) return [];
  const enrichmentMap = collectMediaEnrichmentMap(traces);
  const seen = new Set<string>();
  const cards: SiteSearchVideoCard[] = [];

  for (const trace of traces) {
    if (
      trace.name !== 'search_site_videos' ||
      trace.status !== 'success' ||
      !trace.result ||
      typeof trace.result !== 'object'
    ) {
      continue;
    }
    const results = (trace.result as { results?: unknown }).results;
    if (!Array.isArray(results)) continue;

    for (const item of results) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const playPath =
        typeof record.playPath === 'string' ? record.playPath : '';
      const title = typeof record.title === 'string' ? record.title : '';
      if (!playPath.startsWith('/play?') || !title || seen.has(playPath)) {
        continue;
      }
      seen.add(playPath);

      const enriched = enrichmentMap.get(title.trim());
      const rawActors =
        typeof record.actors === 'string' && record.actors.trim()
          ? formatActorsLabel(record.actors)
          : enriched?.actors;
      const rawDesc =
        typeof record.desc === 'string' && record.desc.trim()
          ? record.desc.trim()
          : enriched?.intro;

      cards.push({
        title,
        year:
          typeof record.year === 'string' && record.year !== 'unknown'
            ? record.year
            : undefined,
        poster:
          typeof record.poster === 'string' && record.poster.trim()
            ? record.poster.trim()
            : undefined,
        actors: rawActors,
        director:
          typeof record.director === 'string' && record.director.trim()
            ? record.director.trim()
            : undefined,
        desc: rawDesc,
        category:
          typeof record.category === 'string' && record.category.trim()
            ? record.category.trim()
            : undefined,
        sourceName:
          typeof record.sourceName === 'string' ? record.sourceName : undefined,
        episodesCount:
          typeof record.episodesCount === 'number'
            ? record.episodesCount
            : undefined,
        remarks:
          typeof record.remarks === 'string' ? record.remarks : undefined,
        rating: enriched?.rating,
        playPath,
      });
    }
  }

  return cards.slice(0, 6);
}
