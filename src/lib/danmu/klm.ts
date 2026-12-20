import { getConfig } from '@/lib/config';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import { resolveAndValidateRemoteUrl } from '@/lib/url-safety';

import { danmuItemKey, parseDanmuComment, readCommentList } from './comments';
import {
  type EpisodeMatchTarget,
  extractEpisodeDate,
  extractEpisodeNumber,
  extractEpisodeSplitDirection,
  extractEpisodeVariant,
  numberedVariantEpisode,
  scoreEpisodeCandidate,
} from './episode-match';
import { isSupportedDanmuPlatformUrl } from './platform-url';
import { MAX_DANMU_INPUT_ITEMS, sampleDanmuItems } from './sampling';
import type {
  DanmuItem,
  KlmDanmuComment,
  KlmDanmuLoadResult,
  KlmDanmuResponse,
  KlmDanmuSegment,
  KlmEpisode,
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

function normalizeKlmComments(
  comments: KlmDanmuComment[],
  limit?: number,
): DanmuItem[] {
  const seen = new Set<string>();
  const normalized: DanmuItem[] = [];
  for (const raw of sampleDanmuItems(comments, MAX_DANMU_INPUT_ITEMS)) {
    const item = parseDanmuComment(raw);
    if (
      !item ||
      item.text.includes('弹幕正在赶来') ||
      item.text.includes('官方弹幕库')
    )
      continue;
    const key = danmuItemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(item);
  }
  return sampleDanmuItems(
    normalized.sort((a, b) => a.time - b.time),
    limit,
  );
}

type KlmCommentFetchOptions = {
  segmentMode?: boolean;
  segmentStart?: number;
  limit?: number;
  signal?: AbortSignal;
};

type CommentTarget = { episodeId: string } | { videoUrl: string };
type SegmentManifest = {
  segments: KlmDanmuSegment[];
  videoDuration?: number;
  expiresAt: number;
};

// 原始描述可能包含平台的临时签名。仅在服务端短暂复用，实例切换时可重新获取。
const manifests = new Map<string, SegmentManifest>();
const MANIFEST_TTL_MS = 5 * 60_000;
const MAX_MANIFESTS = 32;

function readDuration(data: KlmDanmuResponse | null) {
  const info = !Array.isArray(data?.comments) ? data?.comments : undefined;
  return [data?.videoDuration, info?.duration].find(
    (value): value is number =>
      typeof value === 'number' && Number.isFinite(value) && value > 0,
  );
}

function readManifest(data: KlmDanmuResponse | null): SegmentManifest | null {
  if (
    !data ||
    data.success === false ||
    data.errorCode ||
    Array.isArray(data.comments)
  )
    return null;
  const list = data.comments?.segmentList;
  // 前两段已经覆盖整集时，直接使用整集接口及其偏移和合并处理。
  if (!Array.isArray(list) || list.length <= 2) return null;
  // 分片起点是续载标识，缺项或重复会造成静默漏段，直接走整集兜底。
  const starts = new Set<number>();
  for (const part of list) {
    if (
      !part ||
      !Number.isFinite(part.segment_start) ||
      !Number.isFinite(part.segment_end) ||
      part.segment_start < 0 ||
      part.segment_end <= part.segment_start ||
      starts.has(part.segment_start) ||
      typeof part.type !== 'string' ||
      !part.type ||
      typeof part.url !== 'string' ||
      !part.url.trim()
    )
      return null;
    starts.add(part.segment_start);
  }
  const segments = [...list].sort((a, b) => a.segment_start - b.segment_start);
  const videoDuration = readDuration(data);
  if (
    videoDuration &&
    segments[segments.length - 1].segment_start >= videoDuration
  )
    return null;
  if (
    data.videoDuration &&
    data.comments?.duration &&
    Math.abs(data.videoDuration - data.comments.duration) > 1
  ) {
    // 上游整集偏移已改变片长时，用整集接口保留生效的偏移规则。
    return null;
  }
  return {
    segments,
    videoDuration,
    expiresAt: Date.now() + MANIFEST_TTL_MS,
  };
}

async function fetchKlmComments(
  apiBaseUrl: string,
  target: CommentTarget,
  timeout: number,
  options: KlmCommentFetchOptions,
): Promise<KlmDanmuLoadResult> {
  const { segmentStart, signal, limit } = options;
  const endpoint =
    apiBaseUrl +
    '/api/v2/comment' +
    ('episodeId' in target
      ? '/' + encodeURIComponent(target.episodeId) + '?'
      : '?url=' + encodeURIComponent(target.videoUrl) + '&');
  const whole = (
    comments: KlmDanmuComment[],
    videoDuration?: number,
  ): KlmDanmuLoadResult => ({
    danmu: normalizeKlmComments(comments, limit),
    metadata: videoDuration ? { videoDuration } : undefined,
  });
  let videoDuration: number | undefined;
  const trySegments = options.segmentMode || segmentStart !== undefined;
  if (trySegments) {
    let manifest = manifests.get(endpoint);
    if (!manifest || manifest.expiresAt <= Date.now()) {
      const data = await fetchKlmJson<KlmDanmuResponse>(
        endpoint + 'format=json&duration=true&segmentflag=true',
        { signal },
        timeout,
      );
      videoDuration = readDuration(data);
      // 上游命中整集缓存时，即使请求了分片也可能直接返回评论数组。
      const comments = readCommentList(data);
      if (comments?.length) return whole(comments, videoDuration);
      manifest = readManifest(data) ?? undefined;
      if (manifest) {
        manifests.delete(endpoint);
        if (manifests.size >= MAX_MANIFESTS) {
          const oldest = manifests.keys().next().value;
          if (oldest) manifests.delete(oldest);
        }
        manifests.set(endpoint, manifest);
      }
    }
    if (manifest && !signal?.aborted) {
      videoDuration = manifest.videoDuration;
      const segments = manifest.segments;
      const selected =
        segmentStart === undefined
          ? segments.slice(0, 2)
          : segments.filter((s) => s.segment_start === segmentStart);
      const replies = await Promise.all(
        selected.map(async (part) => {
          const response = await fetchKlmJson<KlmDanmuResponse>(
            apiBaseUrl + '/api/v2/segmentcomment?format=json',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(part),
              signal,
            },
            timeout,
          );
          const comments = readCommentList(response);
          return comments ? { start: part.segment_start, comments } : null;
        }),
      );
      const loaded = replies.filter((reply) => reply !== null);
      if (loaded.length) {
        const result = whole(
          loaded.flatMap((reply) => reply.comments),
          videoDuration,
        );
        return {
          danmu: result.danmu,
          metadata: {
            ...target,
            videoDuration,
            partial: true,
            segments:
              segmentStart === undefined
                ? segments.map((s) => ({
                    start: s.segment_start,
                    end: s.segment_end,
                  }))
                : undefined,
            loadedSegments: loaded.map((reply) => reply.start),
          },
        };
      }
      if (!signal?.aborted && manifests.get(endpoint) === manifest) {
        manifests.delete(endpoint);
      }
      // 已匹配到目标，但分片暂时失败。让客户端退避重试，避免静默跳过。
      if (segmentStart !== undefined && selected.length) return { danmu: [] };
    }
    if (signal?.aborted) return { danmu: [] };
  }
  // 缺少片长时优先请求能同时返回弹幕和片长的格式，避免下载两份整集数据。
  const formats =
    trySegments && !videoDuration
      ? ['json&duration=true', 'artplayer.json']
      : ['artplayer.json', 'json&duration=true'];
  for (const format of formats) {
    const data = await fetchKlmJson<KlmDanmuResponse>(
      endpoint + 'format=' + format,
      { signal },
      timeout,
    );
    const comments = readCommentList(data);
    if (comments) return whole(comments, readDuration(data) ?? videoDuration);
    if (signal?.aborted) break;
  }
  return { danmu: [] };
}

function normalizeSearchTitle(text: string): string {
  return text.replace(/[\s\p{P}]+/gu, '').toLowerCase();
}

// 第三级兜底：search/anime 找番剧 → bangumi 拿集列表 → 按「第N期/集」选集。
// 综艺集标题多为「【imgo】 第1期：…」，match 与 search/episodes 接口覆盖不到时仍可命中。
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

  // 并发拉取各来源的集列表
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
      // 打分路径：交出全部集，由 scoreEpisodeCandidate 统一裁决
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

// 有些来源仅标注「20261218(加更版)」。每个来源独立按播出日期计期，
// 同日重复条目只计一次，避免把不同来源的加更混在一起计数。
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
    // 前几期可能是整期，后续才拆成上下段。先按日期计期，再校验方向。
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

    // 常规剧集无日期时严禁错绑其他集数；仅当目标为第 1 集/电影且存在无集号条目时允许匹配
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

/**
 * 打分匹配路径：本地集名可解析出日期/版式时启用。
 *
 * 阶段 1 并发拉取 match + search/episodes，若已有高置信度匹配并成功拉到弹幕则直接返回，
 * 避免串行触发 search/anime + bangumi 导致累计超时；未命中时再补全阶段 2 候选。
 */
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
  const localTitle = meta.episodeTitle.trim();
  const variant = extractEpisodeVariant(localTitle);
  const date = extractEpisodeDate(localTitle, year);
  const globalEpisodeNum = Number.parseInt(episode || '', 10) || 0;
  const variantNumber = numberedVariantEpisode(localTitle, year);
  // 旧客户端会按片源中已有的加更条数计数，缺期时以集名为准。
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
  // 分段正片和带期号的衍生版需要精确匹配，给备用检索和弹幕下载留时间。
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
    matchKlmEpisodeByFileName(
      apiBaseUrl,
      title,
      year,
      String(episodeNum || episode || '1'),
      searchTimeout,
      { localEpisodeTitle: localTitle },
    ),
    searchKlmEpisodeCandidates(apiBaseUrl, title, searchTimeout),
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
      const resolved = normalizeKlmEpisode(candidate);
      if (!resolved) continue;
      triedEpisodeIds.add(resolved.episodeId);
      const result = await fetchKlmComments(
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
    await resolveEpisodeViaAnimeSearch(apiBaseUrl, title, year, episode, {
      softYearFilter: true,
      allEpisodes: true,
      preferVariant: variant,
      strictMatch,
    }),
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
    const resolved = normalizeKlmEpisode(candidate);
    if (!resolved || triedEpisodeIds.has(resolved.episodeId)) continue;
    triedEpisodeIds.add(resolved.episodeId);
    const result = await fetchKlmComments(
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
    resolvedEpisode: normalizeKlmEpisode(ranked[0] || undefined),
  };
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

  const matchCandidate = await matchKlmEpisodeByFileName(
    apiBaseUrl,
    title,
    year,
    meta?.isMovie ? null : episode,
    15000,
    {
      localEpisodeTitle: meta?.episodeTitle,
      isMovie: meta?.isMovie,
    },
  );
  if (matchesTargetEpisode(matchCandidate)) {
    pushCandidate(matchCandidate);
  }
  pushCandidate(await searchKlmEpisode(apiBaseUrl, title, year, episode));
  for (const candidate of await resolveEpisodeViaAnimeSearch(
    apiBaseUrl,
    title,
    year,
    episode,
  )) {
    pushCandidate(normalizeKlmEpisode(candidate));
  }

  // 逐个候选拉弹幕，空结果自动降级到下一候选（最多尝试 3 个，控制最坏耗时）
  for (const candidate of candidates.slice(0, 3)) {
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
