import {
  type EpisodeMatchTarget,
  extractEpisodeDate,
  extractEpisodeNumber,
  extractEpisodeSplitDirection,
  extractEpisodeVariant,
  numberedVariantEpisode,
  scoreEpisodeCandidate,
} from '@/lib/danmu/episode-match';
import type { KlmEpisodeMatch } from '@/lib/danmu/types';

export interface DanmuSearchEpisodeItem {
  episodeId: string;
  episodeTitle: string;
}

export interface DanmuSearchAnimeGroup {
  animeId?: string;
  animeTitle: string;
  episodes: DanmuSearchEpisodeItem[];
}

export interface ExtractEpisodeSubtitleOptions {
  videoTitle?: string | null;
  episodeNumber?: number;
}

export interface MatchDanmuEpisodeSubtitleParams {
  videoTitle: string;
  videoYear?: string | null;
  episodeIndex: number;
  localEpisodeTitle?: string | null;
  variantEpisode?: number;
}

const LEADING_PLATFORM_TAG_RE = /^(?:【[^】]{1,20}】|\[[^\]]{1,20}\])\s*/;
const LEADING_SEPARATOR_RE = /^[\s:：\-—–·|、/]+/;
const LEADING_EPISODE_ARABIC_RE =
  /^第\s*0*(\d{1,4})\s*[集话期](?:\s*(?:[（(]\s*[上下中]\s*[）)]|[上下中]))?(?=$|[\s:：\-—–·|、/]|[^\d])/;
const LEADING_EPISODE_CHINESE_RE =
  /^第\s*[零一二三四五六七八九十百]{1,10}\s*[集话期](?:\s*(?:[（(]\s*[上下中]\s*[）)]|[上下中]))?(?=$|[\s:：\-—–·|、/])/;
const LEADING_EPISODE_CODE_RE =
  /^(?:S\d{1,2}\s*)?EP?\s*0*(\d{1,4})(?=$|[\s:：\-—–·|、/])/i;
const LEADING_BARE_NUMBER_RE =
  /^0*(\d{1,4})(?:[集话期])?(?=$|[\s:：\-—–·|、/])/;
const INLINE_EPISODE_MARKER_RE =
  /\s+第\s*0*(\d{1,4})\s*[集话期](?:\s*(?:[（(]\s*[上下中]\s*[）)]|[上下中]))?(?=$|[\s:：\-—–·|、/])/;
const PURE_EPISODE_MARKER_RE =
  /^(?:第\s*(?:0*\d{1,4}|[零一二三四五六七八九十百]{1,10})\s*[集话期]|(?:S\d{1,2}\s*)?EP?\s*0*\d{1,4}|0*\d{1,4}(?:[集话期])?)$/i;

function normalizeCompareText(text: string): string {
  return text.replace(/[\s\p{P}]+/gu, '').toLowerCase();
}

function stripAnimeMetaSuffix(title: string): string {
  return title
    .replace(/\s+from\s+[A-Za-z0-9_-]+\s*$/i, '')
    .replace(/\s*【[^】]{1,20}】\s*$/g, '')
    .replace(/\s*[（(]\s*(?:19|20)\d{2}\s*[）)]\s*$/, '')
    .replace(/\s+(?:19|20)\d{2}$/, '')
    .trim();
}

function parseSeasonToken(raw: string): number | null {
  if (/^\d+$/.test(raw)) {
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 && n <= 30 ? n : null;
  }
  const map: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
  };
  return map[raw] ?? null;
}

function extractSeasonNumber(title: string): number | null {
  const clean = stripAnimeMetaSuffix(title);
  const cn = clean.match(/第\s*([0-9]{1,2}|[一二三四五六七八九十])\s*[季部]/);
  if (cn) return parseSeasonToken(cn[1]);
  const en = clean.match(/(?:Season\s*|S)(\d{1,2})(?:\b|$)/i);
  if (en) return parseSeasonToken(en[1]);
  const trailingDigit = clean.match(/[^\d\s]\s*([2-9])$/);
  if (trailingDigit) return parseSeasonToken(trailingDigit[1]);
  return null;
}

function stripSeasonSuffix(title: string): string {
  return stripAnimeMetaSuffix(title)
    .replace(/\s*第\s*(?:[0-9]{1,2}|[一二三四五六七八九十])\s*[季部]\s*$/, '')
    .replace(/\s*(?:Season\s*|S)\d{1,2}\s*$/i, '')
    .replace(/([^\d\s])\s*[2-9]$/, '$1')
    .trim();
}

function isAnimeTitleRelevant(videoTitle: string, animeTitle: string): boolean {
  const queryNorm = normalizeCompareText(stripSeasonSuffix(videoTitle));
  const candidateNorm = normalizeCompareText(stripSeasonSuffix(animeTitle));
  if (!queryNorm || !candidateNorm) return false;
  if (candidateNorm.includes(queryNorm) || queryNorm.includes(candidateNorm)) {
    return true;
  }
  const common = Array.from(queryNorm).filter((ch) =>
    candidateNorm.includes(ch),
  ).length;
  return common / queryNorm.length >= 0.6;
}

const LEADING_SEASON_PREFIX_RE =
  /^(?:第\s*(?:[0-9]{1,2}|[一二三四五六七八九十])\s*[季部]|(?:Season\s*|S)\d{1,2})(?=$|[\s:：\-—–·|、/第E0-9])/i;

function stripLeadingVideoTitle(
  text: string,
  videoTitle?: string | null,
): string {
  const baseTitle = stripAnimeMetaSuffix((videoTitle || '').trim());
  if (!baseTitle) return text;

  const stripResidualSeason = (rest: string) =>
    rest
      .replace(LEADING_SEPARATOR_RE, '')
      .replace(LEADING_SEASON_PREFIX_RE, '')
      .replace(LEADING_SEPARATOR_RE, '')
      .trim();

  const candidates = [baseTitle, stripSeasonSuffix(baseTitle)].filter(Boolean);
  for (const candidate of candidates) {
    if (text.startsWith(candidate)) {
      const rest = text.slice(candidate.length);
      if (!rest || /^[\s:：\-—–·|、/第E0-9（(【[]/i.test(rest)) {
        return stripResidualSeason(rest);
      }
    }
    const compactCandidate = candidate.replace(/\s+/g, '');
    if (compactCandidate && text.startsWith(compactCandidate)) {
      const rest = text.slice(compactCandidate.length);
      if (!rest || /^[\s:：\-—–·|、/第E0-9（(【[]/i.test(rest)) {
        return stripResidualSeason(rest);
      }
    }
  }
  return text;
}

/**
 * 从原始分集标题中提取干净的“每集小标题”：
 * - 去掉平台前缀（如【imgo】、[iqiyi]）
 * - 去掉重复的影片名与集数前缀（如 第1集 / 第01集 / EP01 / 01）
 * - 纯集数标签（无实际副标题）返回空字符串，避免界面出现「第1集 第01集」重复
 */
export function extractCleanEpisodeSubtitle(
  rawTitle?: string | null,
  options: ExtractEpisodeSubtitleOptions = {},
): string {
  let text = (rawTitle || '').trim().replace(/\s+/g, ' ');
  if (!text) return '';

  // 连续剥离多个开头平台/来源标签（例如【imgo】【vip】）
  for (let i = 0; i < 3; i += 1) {
    const stripped = text.replace(LEADING_PLATFORM_TAG_RE, '').trim();
    if (stripped === text) break;
    text = stripped;
  }

  text = stripLeadingVideoTitle(text, options.videoTitle);
  text = text.replace(LEADING_SEPARATOR_RE, '').trim();
  if (!text) return '';

  // 如果整体就是纯集数标记（如「第01集」「EP01」「1」），直接视作无小标题
  if (PURE_EPISODE_MARKER_RE.test(text)) {
    return '';
  }

  // 剥离开头集数前缀（保留 8 位日期期号，如「第20261022期...」）
  const strippedEpisode = text
    .replace(LEADING_EPISODE_ARABIC_RE, '')
    .replace(LEADING_EPISODE_CHINESE_RE, '')
    .replace(LEADING_EPISODE_CODE_RE, '')
    .replace(LEADING_BARE_NUMBER_RE, '')
    .replace(LEADING_SEPARATOR_RE, '')
    .trim();

  if (strippedEpisode !== text) {
    text = strippedEpisode;
  } else if (options.videoTitle) {
    const inlineMatch = text.match(INLINE_EPISODE_MARKER_RE);
    if (inlineMatch && inlineMatch.index !== undefined) {
      const prefix = text.slice(0, inlineMatch.index).trim();
      if (prefix && isAnimeTitleRelevant(options.videoTitle, prefix)) {
        text = text
          .slice(inlineMatch.index + inlineMatch[0].length)
          .replace(LEADING_SEPARATOR_RE, '')
          .trim();
      }
    }
  }

  // 剥离后若再次退化为纯集数或与影片名完全相同，返回空字符串
  if (!text || PURE_EPISODE_MARKER_RE.test(text)) {
    return '';
  }
  if (
    options.episodeNumber &&
    /^\d{1,4}$/.test(text) &&
    Number.parseInt(text, 10) === options.episodeNumber
  ) {
    return '';
  }
  if (
    options.videoTitle &&
    normalizeCompareText(text) ===
      normalizeCompareText(stripAnimeMetaSuffix(options.videoTitle))
  ) {
    return '';
  }

  return text;
}

/**
 * 从弹幕服务 `/api/v2/search/episodes` 返回的番剧/剧集分组中，
 * 精确匹配当前播放集并提取清洗后的每集小标题。
 */
export function matchEpisodeTitleFromDanmuAnimes(
  animes: DanmuSearchAnimeGroup[],
  params: MatchDanmuEpisodeSubtitleParams,
): string {
  const videoTitle = params.videoTitle.trim();
  if (!videoTitle || !Array.isArray(animes) || animes.length === 0) {
    return '';
  }

  const targetSeason = extractSeasonNumber(videoTitle);
  const relevantGroups = animes.filter((group) => {
    if (!isAnimeTitleRelevant(videoTitle, group.animeTitle)) return false;
    const candidateSeason = extractSeasonNumber(group.animeTitle);
    if (targetSeason && candidateSeason && targetSeason !== candidateSeason) {
      return false;
    }
    return true;
  });
  if (relevantGroups.length === 0) {
    return '';
  }

  const localTitle = (params.localEpisodeTitle || '').trim();
  const variant = extractEpisodeVariant(localTitle);
  const date = extractEpisodeDate(localTitle, params.videoYear);
  const splitDirection = extractEpisodeSplitDirection(localTitle);
  const variantNumber = numberedVariantEpisode(localTitle, params.videoYear);
  const globalEpisodeNum = params.episodeIndex + 1;
  const localExplicitNum =
    localTitle && variant === '正片' && !date
      ? extractEpisodeNumber(localTitle)
      : null;
  const episodeNum =
    variantNumber ??
    (variant !== '正片' && (params.variantEpisode || 0) > 0
      ? (params.variantEpisode as number)
      : (localExplicitNum ?? globalEpisodeNum));

  const target: EpisodeMatchTarget = {
    title: videoTitle,
    year: params.videoYear || null,
    episodeNum,
    date,
    variant,
    splitDirection,
  };

  type ScoredCandidate = {
    candidate: KlmEpisodeMatch;
    score: number;
    cleanSubtitle: string;
  };

  const matched: ScoredCandidate[] = [];

  for (const group of relevantGroups) {
    for (const ep of group.episodes) {
      const rawEpTitle = (ep.episodeTitle || '').trim();
      if (!rawEpTitle) continue;

      const candidate: KlmEpisodeMatch = {
        episodeId: ep.episodeId,
        episodeTitle: rawEpTitle,
        animeTitle: group.animeTitle,
      };

      const combined = `${group.animeTitle} ${rawEpTitle}`;
      const candidateVariant = extractEpisodeVariant(combined);
      if (variant === '正片' && candidateVariant !== '正片') {
        continue;
      }
      if (variant !== '正片' && candidateVariant !== variant) {
        continue;
      }

      const candidateDate =
        extractEpisodeDate(rawEpTitle, params.videoYear) ??
        extractEpisodeDate(group.animeTitle, params.videoYear);
      if (date && candidateDate && candidateDate !== date) {
        continue;
      }

      const candidateNum = extractEpisodeNumber(rawEpTitle);
      if (date) {
        // 日期型综艺：若候选有日期则已校验日期一致；若候选无日期但有明确集号则按集号校验
        if (!candidateDate && candidateNum !== episodeNum) {
          continue;
        }
      } else {
        // 普通剧集 / 按期号匹配的衍生版：必须精确命中集号，避免张冠李戴
        if (candidateNum !== episodeNum) {
          continue;
        }
      }

      const candidateSplit = extractEpisodeSplitDirection(rawEpTitle);
      if (
        splitDirection &&
        candidateSplit &&
        candidateSplit !== splitDirection
      ) {
        continue;
      }

      const score = scoreEpisodeCandidate(candidate, target);
      const cleanSubtitle = extractCleanEpisodeSubtitle(rawEpTitle, {
        videoTitle,
        episodeNumber: episodeNum,
      });

      matched.push({ candidate, score, cleanSubtitle });
    }
  }

  if (matched.length === 0) {
    return '';
  }

  // 先按匹配度降序；若存在多个同剧多平台源，同等匹配度下优先选择有小标题的条目
  matched.sort((a, b) => {
    const scoreDiff = b.score - a.score;
    if (scoreDiff !== 0) return scoreDiff;
    return Number(Boolean(b.cleanSubtitle)) - Number(Boolean(a.cleanSubtitle));
  });

  const bestScore = matched[0].score;
  // 容忍极小分差（例如同剧无年份标注的平台反而带了完整单集小标题，但不跨年份冲突）
  const bestWithSubtitle = matched.find(
    (item) => item.cleanSubtitle && item.score >= bestScore - 5,
  );
  return bestWithSubtitle?.cleanSubtitle || '';
}

/**
 * 合并弹幕服务分集小标题与本地采集源分集名：
 * 优先使用弹幕服务匹配出的干净小标题，其次回退本地有效副标题。
 */
export function resolvePlayerEpisodeSubtitle(params: {
  videoTitle?: string | null;
  episodeIndex: number;
  localEpisodeName?: string | null;
  danmuEpisodeSubtitle?: string | null;
}): string {
  const fromDanmu = (params.danmuEpisodeSubtitle || '').trim();
  if (fromDanmu) return fromDanmu;

  return extractCleanEpisodeSubtitle(params.localEpisodeName, {
    videoTitle: params.videoTitle,
    episodeNumber: params.episodeIndex + 1,
  });
}
