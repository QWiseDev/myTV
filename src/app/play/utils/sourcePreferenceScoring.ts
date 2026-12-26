import type { SearchResult } from '@/lib/types';
import type { VideoResolutionProbeResult } from '@/lib/utils';

import { calculateSourceScore, parseSpeedToKBps } from './helpers';
import type { BasicDeviceInfo } from './playbackPrimitives';
import { createSourceHistoryLookup } from './sourceSpeedHistory';

/** 历史评分在测速综合分中的权重（无历史按中性 50 分计，保证同一尺度可比） */
const HISTORY_SCORE_WEIGHT = 0.25;
const NEUTRAL_HISTORY_SCORE = 50;

export interface SpeedTestProgress {
  current: number;
  total: number;
  currentSource: string;
  result?: string;
}

export interface PreferenceOptions {
  deviceInfo: BasicDeviceInfo;
  setSpeedTestProgress: (progress: SpeedTestProgress | null) => void;
  /** 当前目标/续播集数索引（默认 0），避免硬编码第 2 集导致测速目标偏差 */
  episodeIndex?: number;
}

export type ReachabilityProbeItem = {
  source: SearchResult;
  pingTime: number;
  available: boolean;
};

export type SpeedBatchResultItem = {
  source: SearchResult;
  testResult: VideoResolutionProbeResult;
};

/**
 * 优先源站点 key（置顶展示 + 优选测速时优先探测）。
 * 电影天堂（dyttzyapi.com）实测响应与下载速度最优。
 * 站点订阅同步按 key 合并、key 通常取域名保持稳定，故此列表不受同步影响；
 * 另按名称兜底匹配，防上游订阅变更 key 后失效。
 */
export const PREFERRED_SOURCE_KEYS: string[] = ['dyttzyapi.com'];

/** 优先源名称兜底（key 变化时仍能按名称命中） */
export const PREFERRED_SOURCE_NAMES: string[] = ['电影天堂'];

/**
 * 解析优选探测应使用的集数 URL：优先匹配当前目标集数，其次回退首条有效 HTTP(S) 地址。
 */
export function pickProbeEpisodeUrl(
  source: SearchResult,
  episodeIndex = 0,
): string | null {
  const episodes = source.episodes || [];
  if (episodes.length === 0) return null;

  const normalize = (raw: string | undefined): string | null => {
    const trimmed = (raw || '').trim();
    if (!trimmed || /^magnet:/i.test(trimmed)) return null;
    return trimmed;
  };

  if (episodeIndex >= 0 && episodeIndex < episodes.length) {
    const preferred = normalize(episodes[episodeIndex]);
    if (preferred) return preferred;
  }

  for (const ep of episodes) {
    const fallback = normalize(ep);
    if (fallback) return fallback;
  }
  return null;
}

export function detectIPadDevice(deviceInfo: BasicDeviceInfo): boolean {
  if (deviceInfo.isIOS && deviceInfo.isTablet) return true;
  const ua = deviceInfo.userAgent || '';
  if (/iPad/i.test(ua)) return true;
  return (
    ua.includes('Macintosh') &&
    typeof navigator !== 'undefined' &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 2
  );
}

/**
 * 聚合搜源结果排序（稳定排序）：
 * 1. 优先源（历史表现不差时）置顶；
 * 2. 本机历史播放流畅的源其次；
 * 3. 无历史/表现一般的源保持原相对顺序；
 * 4. 本机历史上经常卡顿的源（含优先源）沉底。
 */
export function sortSourcesByPriority<
  T extends { source: string; source_name?: string },
>(sources: T[]): T[] {
  if (sources.length <= 1) return sources;
  const history = createSourceHistoryLookup();
  const rankOf = (item: T): number => {
    const byKey = PREFERRED_SOURCE_KEYS.indexOf(item.source);
    if (byKey !== -1) return byKey;
    const name = (item.source_name || '').toLowerCase();
    const byName = PREFERRED_SOURCE_NAMES.findIndex((n) =>
      name.includes(n.toLowerCase()),
    );
    return byName === -1
      ? Number.MAX_SAFE_INTEGER
      : PREFERRED_SOURCE_KEYS.length + byName;
  };
  const tierOf = (item: T, rank: number): number => {
    const grade = history.getGrade(item.source);
    if (grade === 'bad') return 3;
    if (rank !== Number.MAX_SAFE_INTEGER) return 0;
    if (grade === 'good') return 1;
    return 2;
  };

  return sources
    .map((item, index) => {
      const rank = rankOf(item);
      return { item, index, rank, tier: tierOf(item, rank) };
    })
    .sort((a, b) => a.tier - b.tier || a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
}

export function isSuccessfulProbeResult(
  item: SpeedBatchResultItem | null | undefined,
): item is SpeedBatchResultItem {
  if (!item) return false;
  const { testResult } = item;
  return (
    testResult.success !== false &&
    testResult.pingTime > 0 &&
    testResult.pingTime < 9999
  );
}

/** 判断首批成功结果中是否已有实测高速且画质明确的优质源 */
export function hasFastClearSource(
  successfulResults: SpeedBatchResultItem[],
): boolean {
  return successfulResults.some((result) => {
    const { quality, loadSpeed } = result.testResult;
    const speedKBps = parseSpeedToKBps(loadSpeed);
    if (speedKBps <= 0) return false;

    if (quality === '4K' || quality === '2K') return speedKBps >= 3 * 1024;
    if (quality === '1080p') return speedKBps >= 2 * 1024;
    return speedKBps >= 2 * 1024 && quality !== '未知';
  });
}

/**
 * 从测试结果中选择最佳源
 */
export function selectBestSource(
  successfulResults: SpeedBatchResultItem[],
): SearchResult {
  const validSpeeds = successfulResults
    .map((result) => parseSpeedToKBps(result.testResult.loadSpeed))
    .filter((speed) => speed > 0);
  const maxSpeed = validSpeeds.length > 0 ? Math.max(...validSpeeds) : 0;

  const validPings = successfulResults
    .map((result) => result.testResult.pingTime)
    .filter((ping) => ping > 0 && ping < 9999);
  const minPing = validPings.length > 0 ? Math.min(...validPings) : 50;
  const maxPing = validPings.length > 0 ? Math.max(...validPings) : 1000;

  const history = createSourceHistoryLookup();
  const resultsWithScore = successfulResults.map((result) => {
    const probeScore = calculateSourceScore(
      result.testResult,
      maxSpeed,
      minPing,
      maxPing,
    );
    const historyScore =
      history.getScore(result.source.source) ?? NEUTRAL_HISTORY_SCORE;
    return {
      ...result,
      score:
        probeScore * (1 - HISTORY_SCORE_WEIGHT) +
        historyScore * HISTORY_SCORE_WEIGHT,
    };
  });

  resultsWithScore.sort((a, b) => b.score - a.score);
  return resultsWithScore[0].source;
}

/**
 * 计算 iPad 源的评分（基于响应时间和源可靠性），支持复用单次创建的 historyLookup。
 */
export function calculateIPadScore(
  source: SearchResult,
  pingTime: number,
  historyLookup?: ReturnType<typeof createSourceHistoryLookup>,
): number {
  let score = 0;

  const pingScore = Math.max(0, 100 - pingTime / 50);
  score += pingScore * 0.7;

  const isPreferredByKey = PREFERRED_SOURCE_KEYS.includes(source.source);
  const isPreferredByName = PREFERRED_SOURCE_NAMES.some((n) =>
    source.source_name?.toLowerCase().includes(n.toLowerCase()),
  );
  const history = historyLookup ?? createSourceHistoryLookup();
  const historyScore = history.getScore(source.source);
  const reliabilityScore =
    historyScore ?? (isPreferredByKey || isPreferredByName ? 100 : 60);

  score += reliabilityScore * 0.3;

  return Math.round(score * 100) / 100;
}
