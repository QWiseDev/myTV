import {
  type EpisodeMatchTarget,
  extractEpisodeDate,
  extractEpisodeNumber,
  extractEpisodeSplitDirection,
  extractEpisodeVariant,
  numberedVariantEpisode,
  scoreEpisodeCandidate,
} from './episode-match';
import type {
  CommentTarget,
  FetchKlmJsonFn,
  KlmCommentFetchOptions,
} from './klm-comments';
import type {
  KlmDanmuLoadResult,
  KlmEpisode,
  KlmEpisodeMatch,
  KlmResolvedEpisode,
} from './types';

function normalizeSearchTitle(text: string): string {
  return text.replace(/[\s\p{P}]+/gu, '').toLowerCase();
}

export async function resolveEpisodeViaAnimeSearchWithClient(
  fetchKlmJson: FetchKlmJsonFn,
  apiBaseUrl: string,
  title: string,
  year?: string | null,
  episode?: string | null,
  options: {
    softYearFilter?: boolean;
    allEpisodes?: boolean;
    preferVariant?: string;
    strictMatch?: boolean;
  } = {},
): Promise<KlmEpisodeMatch[]> {
  if (!title.trim()) return [];

  const searchData = await fetchKlmJson<{
    success?: boolean;
    animes?: Array<{ animeId?: number | string; animeTitle?: string }>;
  }>(
    `${apiBaseUrl}/api/v2/search/anime?keyword=${encodeURIComponent(title)}`,
    {},
    options.strictMatch ? 5000 : 10000,
  );
  if (!searchData?.success || !Array.isArray(searchData.animes)) return [];

  const derivativePattern = /沉浸版|加更|抢鲜|抢先|花絮|预告|纯享|解说/;
  const queryNorm = normalizeSearchTitle(title);
  const scoreAnime = (animeTitle: string): number => {
    let score = 0;
    const norm = normalizeSearchTitle(animeTitle);
    if (queryNorm && norm.includes(queryNorm)) score += 30;
    if (year && animeTitle.includes(year)) score += 20;
    const animeVariant = extractEpisodeVariant(animeTitle);
    if (options.preferVariant && options.preferVariant !== '正片') {
      score += animeVariant === options.preferVariant ? 40 : -10;
    } else {
      score += derivativePattern.test(animeTitle) ? -10 : 10;
    }
    return score;
  };

  const animes = searchData.animes
    .filter((anime) => {
      if (!anime.animeId) return false;
      if (options.softYearFilter) return true;
      if (!year) return true;
      return anime.animeTitle?.includes(year);
    })
    .sort(
      (a, b) => scoreAnime(b.animeTitle || '') - scoreAnime(a.animeTitle || ''),
    )
    .slice(0, 4);

  if (animes.length === 0) return [];

  const episodeNum = Number.parseInt(episode || '1', 10) || 1;

  const details = await Promise.allSettled(
    animes.map((anime) =>
      fetchKlmJson<{ bangumi?: { episodes?: KlmEpisode[] } }>(
        `${apiBaseUrl}/api/v2/bangumi/${encodeURIComponent(
          String(anime.animeId),
        )}`,
        {},
        options.strictMatch ? 4000 : 8000,
      ).then((data) => ({
        animeTitle: anime.animeTitle,
        episodes: data?.bangumi?.episodes || [],
      })),
    ),
  );

  const candidates: KlmEpisodeMatch[] = [];
  for (const result of details) {
    if (result.status !== 'fulfilled') continue;
    const { animeTitle, episodes } = result.value;
    if (options.allEpisodes) {
      for (const item of episodes) {
        if (item.episodeId) {
          candidates.push({ ...item, animeTitle });
        }
      }
      continue;
    }
    const matched = episodes.find(
      (item) => extractEpisodeNumber(item.episodeTitle || '') === episodeNum,
    );
    if (matched?.episodeId) {
      candidates.push({ ...matched, animeTitle });
    }
  }

  return candidates;
}

function selectNumberedVariant(
  candidates: KlmEpisodeMatch[],
  target: EpisodeMatchTarget,
): KlmEpisodeMatch[] {
  const exact: KlmEpisodeMatch[] = [];
  const bySource = new Map<string, Map<string, KlmEpisodeMatch[]>>();
  for (const item of candidates) {
    const label = item.episodeTitle || '';
    const source = item.animeTitle || '';
    if (extractEpisodeVariant(`${source} ${label}`) !== target.variant)
      continue;
    const samePart =
      extractEpisodeSplitDirection(label) === target.splitDirection;
    const number = extractEpisodeNumber(label);
    if (samePart && number === target.episodeNum) exact.push(item);
    const date = extractEpisodeDate(label, target.year);
    if (!date) continue;
    const dates = bySource.get(source) ?? new Map<string, KlmEpisodeMatch[]>();
    const entries = dates.get(date) ?? [];
    if (samePart && number === null) entries.push(item);
    dates.set(date, entries);
    bySource.set(source, dates);
  }

  if (exact.length) return exact;
  const inferred: KlmEpisodeMatch[] = [];
  for (const dates of bySource.values()) {
    const date = [...dates.keys()].sort()[target.episodeNum - 1];
    if (date) inferred.push(...(dates.get(date) ?? []));
  }
  return inferred;
}

function selectScoringPool(
  candidates: KlmEpisodeMatch[],
  target: EpisodeMatchTarget,
): KlmEpisodeMatch[] {
  if (target.variant === '正片' && !target.date && target.episodeNum > 0) {
    const exactOrdinalPool = candidates.filter(
      (item) =>
        extractEpisodeNumber(item.episodeTitle || '') === target.episodeNum,
    );
    if (exactOrdinalPool.length > 0) {
      return exactOrdinalPool;
    }

    if (target.episodeNum === 1 && !target.splitDirection) {
      return candidates.filter(
        (item) => extractEpisodeNumber(item.episodeTitle || '') === null,
      );
    }
    return [];
  }

  return candidates;
}

function matchesEpisodeMetadata(
  candidate: KlmEpisodeMatch,
  target: EpisodeMatchTarget,
  allowMissing: boolean,
): boolean {
  const combined = `${candidate.animeTitle || ''} ${candidate.episodeTitle || ''}`;
  const variant = extractEpisodeVariant(combined);
  const unspecifiedVariant = variant === '正片' && !combined.includes('正片');
  if (variant !== target.variant && !(allowMissing && unspecifiedVariant)) {
    return false;
  }

  if (target.date) {
    const candidateDate =
      extractEpisodeDate(candidate.episodeTitle || '', target.year) ??
      extractEpisodeDate(candidate.animeTitle || '', target.year);
    if (candidateDate !== target.date && !(allowMissing && !candidateDate)) {
      return false;
    }
  }

  if (target.splitDirection) {
    const candidateDirection = extractEpisodeSplitDirection(
      candidate.episodeTitle || '',
    );
    if (
      candidateDirection !== target.splitDirection &&
      !(allowMissing && !candidateDirection)
    ) {
      return false;
    }
  }

  if (!allowMissing && !target.date && target.episodeNum > 0) {
    const num = extractEpisodeNumber(candidate.episodeTitle || '');
    if (num !== null && num !== target.episodeNum) {
      return false;
    }
  }

  return true;
}

export interface KlmScoringDeps {
  fetchKlmJson: FetchKlmJsonFn;
  matchByFileName: (
    apiBaseUrl: string,
    title: string,
    year?: string | null,
    episode?: string | null,
    timeout?: number,
    options?: { localEpisodeTitle?: string | null },
  ) => Promise<KlmEpisodeMatch | null>;
  searchCandidates: (
    apiBaseUrl: string,
    title: string,
    timeout?: number,
  ) => Promise<KlmEpisodeMatch[]>;
  normalizeEpisode: (candidate?: KlmEpisodeMatch) => KlmResolvedEpisode | null;
  fetchComments: (
    apiBaseUrl: string,
    target: CommentTarget,
    timeout: number,
    options: KlmCommentFetchOptions,
  ) => Promise<KlmDanmuLoadResult>;
}

/**
 * 打分匹配路径：本地集名可解析出日期/版式时启用。
 */
export async function resolveEpisodeByScoringWithDeps(
  deps: KlmScoringDeps,
  apiBaseUrl: string,
  title: string,
  year: string | null | undefined,
  episode: string | null | undefined,
  meta: { episodeTitle: string; variantEpisode: number },
  options: KlmCommentFetchOptions = {},
): Promise<
  KlmDanmuLoadResult & { resolvedEpisode: KlmResolvedEpisode | null }
> {
  const localTitle = meta.episodeTitle.trim();
  const variant = extractEpisodeVariant(localTitle);
  const date = extractEpisodeDate(localTitle, year);
  const globalEpisodeNum = Number.parseInt(episode || '', 10) || 0;
  const variantNumber = numberedVariantEpisode(localTitle, year);
  const episodeNum =
    variantNumber ??
    (variant !== '正片' && meta.variantEpisode > 0
      ? meta.variantEpisode
      : globalEpisodeNum);

  const target: EpisodeMatchTarget = {
    title,
    year: year || null,
    episodeNum,
    date,
    variant,
    splitDirection: extractEpisodeSplitDirection(localTitle),
  };
  const splitEpisode = Boolean(
    target.splitDirection &&
    variant === '正片' &&
    !date &&
    extractEpisodeNumber(localTitle),
  );
  const strictMatch = splitEpisode || Boolean(variantNumber);
  const searchTimeout = strictMatch ? 8000 : 15000;
  const commentTimeout = strictMatch ? 10000 : 15000;

  const candidates: KlmEpisodeMatch[] = [];
  const triedEpisodeIds = new Set<string>();
  const pushAll = (items: KlmEpisodeMatch[]) => {
    for (const item of items) {
      if (
        item.episodeId &&
        !candidates.some((x) => String(x.episodeId) === String(item.episodeId))
      ) {
        candidates.push(item);
      }
    }
  };

  const [matchCandidate, searchCandidates] = await Promise.all([
    deps.matchByFileName(
      apiBaseUrl,
      title,
      year,
      String(episodeNum || episode || '1'),
      searchTimeout,
      { localEpisodeTitle: localTitle },
    ),
    deps.searchCandidates(apiBaseUrl, title, searchTimeout),
  ]);
  if (matchCandidate) pushAll([matchCandidate]);
  pushAll(searchCandidates);

  const matchingCandidates = (allowMissing: boolean) =>
    variantNumber
      ? selectNumberedVariant(candidates, target)
      : selectScoringPool(candidates, target).filter((item) =>
          matchesEpisodeMetadata(item, target, allowMissing),
        );
  const stage1Pool = matchingCandidates(false);
  if (stage1Pool.length > 0) {
    const rankedStage1 = [...stage1Pool].sort(
      (a, b) =>
        scoreEpisodeCandidate(b, target) - scoreEpisodeCandidate(a, target),
    );
    for (const candidate of rankedStage1.slice(0, 3)) {
      const resolved = deps.normalizeEpisode(candidate);
      if (!resolved) continue;
      triedEpisodeIds.add(resolved.episodeId);
      const result = await deps.fetchComments(
        apiBaseUrl,
        { episodeId: resolved.episodeId },
        commentTimeout,
        options,
      );
      if (result.danmu.length || result.metadata?.partial) {
        return { ...result, resolvedEpisode: resolved };
      }
    }
  }

  pushAll(
    await resolveEpisodeViaAnimeSearchWithClient(
      deps.fetchKlmJson,
      apiBaseUrl,
      title,
      year,
      episode,
      {
        softYearFilter: true,
        allEpisodes: true,
        preferVariant: variant,
        strictMatch,
      },
    ),
  );
  if (candidates.length === 0) {
    return { danmu: [], resolvedEpisode: null };
  }

  const pool = matchingCandidates(!strictMatch);
  if (pool.length === 0) {
    return { danmu: [], resolvedEpisode: null };
  }

  const ranked = [...pool].sort(
    (a, b) =>
      scoreEpisodeCandidate(b, target) - scoreEpisodeCandidate(a, target),
  );

  for (const candidate of ranked.slice(0, 3)) {
    const resolved = deps.normalizeEpisode(candidate);
    if (!resolved || triedEpisodeIds.has(resolved.episodeId)) continue;
    triedEpisodeIds.add(resolved.episodeId);
    const result = await deps.fetchComments(
      apiBaseUrl,
      { episodeId: resolved.episodeId },
      commentTimeout,
      options,
    );
    if (result.danmu.length || result.metadata?.partial) {
      return { ...result, resolvedEpisode: resolved };
    }
  }

  return {
    danmu: [],
    resolvedEpisode: deps.normalizeEpisode(ranked[0] || undefined),
  };
}
