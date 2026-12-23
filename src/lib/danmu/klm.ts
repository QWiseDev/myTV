import { getConfig } from '@/lib/config';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import { resolveAndValidateRemoteUrl } from '@/lib/url-safety';

import { extractEpisodeNumber } from './episode-match';
import {
  type CommentTarget,
  fetchKlmCommentsWithClient,
  type KlmCommentFetchOptions,
} from './klm-comments';
import {
  resolveEpisodeByScoringWithDeps,
  resolveEpisodeViaAnimeSearchWithClient,
} from './klm-scoring';
import { isSupportedDanmuPlatformUrl } from './platform-url';
import type {
  DanmuItem,
  KlmDanmuLoadResult,
  KlmEpisodeMatch,
  KlmMatchResponse,
  KlmResolvedEpisode,
  KlmSearchEpisodesResponse,
} from './types';

export { extractEpisodeNumber } from './episode-match';

async function getDanmuApiBase(): Promise<string | null> {
  try {
    const config = await getConfig();
    const apiBaseUrl = config.DanmuConfig?.apiBaseUrl?.trim();
    if (!apiBaseUrl) return null;

    return apiBaseUrl.replace(/\/+$/, '');
  } catch (error) {
    console.warn('读取弹幕 API 配置失败，跳过自建弹幕 API:', error);
    return null;
  }
}

async function fetchKlmJson<T>(
  apiUrl: string,
  options: RequestInit = {},
  timeout = 12000,
): Promise<T | null> {
  if (options.signal?.aborted) return null;
  try {
    // 地址来自管理端配置，允许指向 docker 内网的弹幕服务。
    await resolveAndValidateRemoteUrl(apiUrl, {
      allowHttp: true,
      allowPrivateNetwork: true,
    });
  } catch (validationError) {
    console.warn('自建弹幕 API 地址未通过安全校验，跳过请求:', validationError);
    return null;
  }

  const headers = new Headers(options.headers);
  if (!headers.has('User-Agent')) {
    headers.set(
      'User-Agent',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    );
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json, text/plain, */*');
  }

  try {
    return await withAbortableTimeout(
      async (signal) => {
        const response = await fetch(apiUrl, {
          ...options,
          signal,
          headers,
          redirect: 'error',
        });

        if (!response.ok) {
          return null;
        }

        return (await response.json()) as T;
      },
      timeout,
      options.signal ?? undefined,
    );
  } catch (error) {
    if (options.signal?.aborted) return null;
    if (
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      console.error(`❌ 自建弹幕API请求超时 (${timeout / 1000}秒)`);
    } else {
      console.error('❌ 自建弹幕API请求失败:', error);
    }
    return null;
  }
}

function normalizeKlmEpisode(
  episode: KlmEpisodeMatch | undefined,
): KlmResolvedEpisode | null {
  if (!episode?.episodeId) return null;
  return {
    episodeId: String(episode.episodeId),
    animeTitle: episode.animeTitle,
    episodeTitle: episode.episodeTitle,
  };
}

function parseChineseSeasonNum(raw: string): number | null {
  const digits: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  if (raw === '十') return 10;
  if (/^\d+$/.test(raw)) {
    const num = Number.parseInt(raw, 10);
    return Number.isFinite(num) && num > 0 && num <= 99 ? num : null;
  }
  const match = raw.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  if (match) {
    const tens = (match[1] ? digits[match[1]] : 1) * 10;
    const ones = match[2] ? digits[match[2]] : 0;
    return tens + ones;
  }
  return raw.length === 1 && digits[raw] ? digits[raw] : null;
}

const SPECIAL_EPISODE_RE = /(?:特别篇|番外|OVA|OAD|\bSP\b|Special)/i;

/**
 * 构造符合 danmu_api v2 `/api/v2/match` 最佳实践的媒体库文件名：
 * - 单集电影：`Title (2019)`（不强拼集号，避免被误按电视剧匹配）
 * - 电视剧/番剧：`Title (2019) - S01E01`（自动识别标题内季号与特别篇 S00）
 */
export function buildMatchFileName(params: {
  title: string;
  year?: string | null;
  episode?: string | null;
  localEpisodeTitle?: string | null;
  isMovie?: boolean;
}): string {
  const rawTitle = params.title.trim();
  const cleanYear = (params.year || '').trim().match(/^(?:19|20)\d{2}$/)?.[0];

  let baseTitle = rawTitle;
  let season = 1;

  const cnSeason = baseTitle.match(
    /\s*第\s*([0-9]{1,2}|[一二三四五六七八九十]{1,3})\s*[季部]\s*$/,
  );
  const enSeason = baseTitle.match(/\s*(?:Season\s*|S)(\d{1,2})\s*$/i);
  if (cnSeason) {
    const parsed = parseChineseSeasonNum(cnSeason[1]);
    if (parsed) {
      season = parsed;
      baseTitle = baseTitle.slice(0, cnSeason.index).trim() || rawTitle;
    }
  } else if (enSeason) {
    const parsed = Number.parseInt(enSeason[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      season = parsed;
      baseTitle = baseTitle.slice(0, enSeason.index).trim() || rawTitle;
    }
  }

  const titleWithYear = cleanYear ? `${baseTitle} (${cleanYear})` : baseTitle;
  const episodeNum = Number.parseInt(params.episode || '', 10);
  if (params.isMovie || !Number.isFinite(episodeNum) || episodeNum <= 0) {
    return titleWithYear;
  }

  if (
    params.localEpisodeTitle &&
    SPECIAL_EPISODE_RE.test(params.localEpisodeTitle)
  ) {
    season = 0;
  }

  const s = String(season).padStart(2, '0');
  const e = String(episodeNum).padStart(2, '0');
  return `${titleWithYear} - S${s}E${e}`;
}

const SEARCH_EPISODES_CACHE_TTL_MS = 3 * 60_000;
const MAX_SEARCH_EPISODES_CACHE_ENTRIES = 64;

const searchEpisodesCache = new Map<
  string,
  { data: KlmSearchEpisodesResponse; expiresAt: number }
>();
const searchEpisodesInFlight = new Map<
  string,
  Promise<KlmSearchEpisodesResponse | null>
>();

export function clearKlmSearchCache(): void {
  searchEpisodesCache.clear();
  searchEpisodesInFlight.clear();
}

/**
 * 共享短时缓存 + 单飞去重查询 `/api/v2/search/episodes`：
 * 播放页小标题查询与弹幕匹配同时触发时合并为 1 次上游请求。
 */
export async function searchKlmEpisodesCached(
  apiBaseUrl: string,
  anime: string,
  episode?: string | null,
  timeout = 15000,
  signal?: AbortSignal,
): Promise<KlmSearchEpisodesResponse | null> {
  const normalizedBase = apiBaseUrl.trim().replace(/\/+$/, '');
  const normalizedAnime = anime.trim();
  const normalizedEpisode = (episode || '').trim();
  if (!normalizedBase || !normalizedAnime) return null;

  const cacheKey = `${normalizedBase}\u0000${normalizedAnime.toLowerCase()}\u0000${normalizedEpisode}`;
  const now = Date.now();
  const cached = searchEpisodesCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const existing = searchEpisodesInFlight.get(cacheKey);
  if (existing && !signal) {
    return existing;
  }

  const params = new URLSearchParams({ anime: normalizedAnime });
  if (normalizedEpisode) params.set('episode', normalizedEpisode);

  const task = (async () => {
    const data = await fetchKlmJson<KlmSearchEpisodesResponse>(
      `${normalizedBase}/api/v2/search/episodes?${params}`,
      signal ? { signal } : {},
      timeout,
    );
    if (data?.success && Array.isArray(data.animes)) {
      if (searchEpisodesCache.size >= MAX_SEARCH_EPISODES_CACHE_ENTRIES) {
        const oldest = searchEpisodesCache.keys().next().value;
        if (oldest) searchEpisodesCache.delete(oldest);
      }
      searchEpisodesCache.set(cacheKey, {
        data,
        expiresAt: Date.now() + SEARCH_EPISODES_CACHE_TTL_MS,
      });
    }
    return data;
  })();

  if (!signal) {
    searchEpisodesInFlight.set(cacheKey, task);
    void task.finally(() => {
      if (searchEpisodesInFlight.get(cacheKey) === task) {
        searchEpisodesInFlight.delete(cacheKey);
      }
    });
  }
  return task;
}

async function matchKlmEpisodeByFileName(
  apiBaseUrl: string,
  title: string,
  year?: string | null,
  episode?: string | null,
  timeout = 15000,
  options: { localEpisodeTitle?: string | null; isMovie?: boolean } = {},
): Promise<KlmResolvedEpisode | null> {
  const fileName = buildMatchFileName({
    title,
    year,
    episode,
    localEpisodeTitle: options.localEpisodeTitle,
    isMovie: options.isMovie,
  });
  const apiUrl = `${apiBaseUrl}/api/v2/match`;

  const data = await fetchKlmJson<KlmMatchResponse>(
    apiUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName }),
    },
    timeout,
  );

  if (!data?.success || !data.isMatched || !Array.isArray(data.matches)) {
    return null;
  }

  return normalizeKlmEpisode(data.matches[0]);
}

// 按集数从候选中精确挑选：缺集时返回 null，避免错绑其他集的弹幕
function pickKlmEpisodeByNumber(
  candidates: KlmEpisodeMatch[],
  episodeNum: number,
): KlmEpisodeMatch | null {
  return (
    candidates.find(
      (item) => extractEpisodeNumber(item.episodeTitle || '') === episodeNum,
    ) || null
  );
}

async function searchKlmEpisode(
  apiBaseUrl: string,
  title: string,
  year?: string | null,
  episode?: string | null,
): Promise<KlmResolvedEpisode | null> {
  const data = await searchKlmEpisodesCached(apiBaseUrl, title, episode, 15000);

  if (!data?.success || !Array.isArray(data.animes)) return null;

  const candidates = data.animes
    .filter((anime) => {
      if (!year) return true;
      return anime.animeTitle?.includes(year);
    })
    .flatMap((anime) =>
      (anime.episodes || []).map((item) => ({
        ...item,
        animeTitle: anime.animeTitle,
      })),
    );

  const episodeNum = Number.parseInt(episode || '', 10);
  const selected =
    episodeNum > 0
      ? pickKlmEpisodeByNumber(candidates, episodeNum)
      : candidates[0];

  return normalizeKlmEpisode(selected || undefined);
}

// 打分路径用：返回全部候选（不做年份硬过滤，年份交给 scoreEpisodeCandidate）
async function searchKlmEpisodeCandidates(
  apiBaseUrl: string,
  title: string,
  timeout = 15000,
): Promise<KlmEpisodeMatch[]> {
  const data = await searchKlmEpisodesCached(apiBaseUrl, title, null, timeout);

  if (!data?.success || !Array.isArray(data.animes)) return [];

  return data.animes.flatMap((anime) =>
    (anime.episodes || []).map((item) => ({
      ...item,
      animeTitle: anime.animeTitle,
    })),
  );
}

async function fetchKlmComments(
  apiBaseUrl: string,
  target: CommentTarget,
  timeout: number,
  options: KlmCommentFetchOptions,
): Promise<KlmDanmuLoadResult> {
  return fetchKlmCommentsWithClient(
    fetchKlmJson,
    apiBaseUrl,
    target,
    timeout,
    options,
  );
}

async function resolveEpisodeViaAnimeSearch(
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
  return resolveEpisodeViaAnimeSearchWithClient(
    fetchKlmJson,
    apiBaseUrl,
    title,
    year,
    episode,
    options,
  );
}

async function resolveEpisodeByScoring(
  apiBaseUrl: string,
  title: string,
  year: string | null | undefined,
  episode: string | null | undefined,
  meta: { episodeTitle: string; variantEpisode: number },
  options: KlmCommentFetchOptions = {},
): Promise<
  KlmDanmuLoadResult & { resolvedEpisode: KlmResolvedEpisode | null }
> {
  return resolveEpisodeByScoringWithDeps(
    {
      fetchKlmJson,
      matchByFileName: matchKlmEpisodeByFileName,
      searchCandidates: searchKlmEpisodeCandidates,
      normalizeEpisode: normalizeKlmEpisode,
      fetchComments: fetchKlmComments,
    },
    apiBaseUrl,
    title,
    year,
    episode,
    meta,
    options,
  );
}

async function fetchDanmuFromKlmEpisode(
  title: string,
  year?: string | null,
  episode?: string | null,
  meta?: {
    episodeTitle?: string | null;
    variantEpisode?: number | null;
    isMovie?: boolean;
  } | null,
  options: KlmCommentFetchOptions = {},
): Promise<
  KlmDanmuLoadResult & { resolvedEpisode: KlmResolvedEpisode | null }
> {
  const apiBaseUrl = await getDanmuApiBase();
  if (!apiBaseUrl || !title.trim()) {
    return { danmu: [], resolvedEpisode: null };
  }

  // 本地集名可用时走打分匹配（日期 + 中文版式 + 序数）
  if (meta?.episodeTitle?.trim() && !meta.isMovie) {
    return resolveEpisodeByScoring(
      apiBaseUrl,
      title,
      year,
      episode,
      {
        episodeTitle: meta.episodeTitle,
        variantEpisode: meta.variantEpisode || 0,
      },
      options,
    );
  }

  // legacy 路径（缺省 episode_title 或单集电影）
  // 三级候选：文件名匹配 → search/episodes → search/anime + bangumi 组合
  const candidates: KlmResolvedEpisode[] = [];
  const pushCandidate = (candidate: KlmResolvedEpisode | null) => {
    if (
      candidate &&
      !candidates.some((item) => item.episodeId === candidate.episodeId)
    ) {
      candidates.push(candidate);
    }
  };
  // 指定集数时复核候选集标题，拦截 match 按标题相似度错配的集（如「第2集」错配「第1期」）
  const matchesTargetEpisode = (candidate: KlmResolvedEpisode | null) => {
    if (meta?.isMovie) return true;
    const episodeNum = Number.parseInt(episode || '', 10);
    if (!Number.isFinite(episodeNum) || episodeNum <= 0) return true;
    return extractEpisodeNumber(candidate?.episodeTitle || '') === episodeNum;
  };

  const triedEpisodeIds = new Set<string>();
  const tryFetchCandidates = async (
    batch: KlmResolvedEpisode[],
  ): Promise<
    (KlmDanmuLoadResult & { resolvedEpisode: KlmResolvedEpisode }) | null
  > => {
    for (const candidate of batch) {
      if (triedEpisodeIds.size >= 3) return null;
      if (triedEpisodeIds.has(candidate.episodeId)) continue;
      triedEpisodeIds.add(candidate.episodeId);
      const result = await fetchKlmComments(
        apiBaseUrl,
        { episodeId: candidate.episodeId },
        15000,
        options,
      );
      if (result.danmu.length || result.metadata?.partial) {
        return { ...result, resolvedEpisode: candidate };
      }
    }
    return null;
  };

  // Stage 1：并发拉取文件名匹配与 search/episodes，命中即直接返回，免去重型番剧二级搜索
  const [matchCandidate, episodeCandidate] = await Promise.all([
    matchKlmEpisodeByFileName(
      apiBaseUrl,
      title,
      year,
      meta?.isMovie ? null : episode,
      15000,
      {
        localEpisodeTitle: meta?.episodeTitle,
        isMovie: meta?.isMovie,
      },
    ),
    searchKlmEpisode(apiBaseUrl, title, year, episode),
  ]);
  if (matchesTargetEpisode(matchCandidate)) {
    pushCandidate(matchCandidate);
  }
  pushCandidate(episodeCandidate);

  const stage1Result = await tryFetchCandidates(candidates);
  if (stage1Result) {
    return stage1Result;
  }

  // Stage 2：仅在 Stage 1 未拉到有效弹幕且仍有尝试配额时，降级执行 search/anime + bangumi 组合
  if (triedEpisodeIds.size < 3) {
    const stage2Start = candidates.length;
    for (const candidate of await resolveEpisodeViaAnimeSearch(
      apiBaseUrl,
      title,
      year,
      episode,
    )) {
      pushCandidate(normalizeKlmEpisode(candidate));
    }
    const stage2Result = await tryFetchCandidates(
      candidates.slice(stage2Start),
    );
    if (stage2Result) {
      return stage2Result;
    }
  }

  return {
    danmu: [],
    resolvedEpisode: candidates[0] || null,
  };
}

async function fetchDanmuFromKlmEpisodeId(
  episodeId: string,
  options: KlmCommentFetchOptions,
) {
  const apiBaseUrl = await getDanmuApiBase();
  const result = apiBaseUrl
    ? await fetchKlmComments(apiBaseUrl, { episodeId }, 15000, options)
    : { danmu: [] };
  return { ...result, resolvedEpisode: { episodeId } };
}

async function fetchDanmuFromKlmAPIResult(
  videoUrl: string,
  options: KlmCommentFetchOptions = {},
): Promise<KlmDanmuLoadResult> {
  const apiBaseUrl = await getDanmuApiBase();
  if (!apiBaseUrl) return { danmu: [] };
  const timeout = videoUrl.includes('iqiyi.com') ? 30000 : 20000;
  return fetchKlmComments(apiBaseUrl, { videoUrl }, timeout, options);
}

// 从自建 danmu_api 获取弹幕数据（复用 fetchKlmJson：超时/非 2xx/解析失败均归一为空结果）
async function fetchDanmuFromKlmAPI(videoUrl: string): Promise<DanmuItem[]> {
  return (await fetchDanmuFromKlmAPIResult(videoUrl)).danmu;
}

export {
  fetchDanmuFromKlmAPI,
  fetchDanmuFromKlmAPIResult,
  fetchDanmuFromKlmEpisode,
  fetchDanmuFromKlmEpisodeId,
  getDanmuApiBase,
  isSupportedDanmuPlatformUrl,
};
