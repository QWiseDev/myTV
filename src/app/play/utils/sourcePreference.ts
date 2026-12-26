/**
 * 播放源优选工具
 * 管理播放源的智能选择、测速和评分逻辑
 */

import type { SearchResult } from '@/lib/types';

import {
  probeReachableCandidatesForBest,
  probeSourcesInBatches,
  runReachabilityProbeBatches,
  testSourceBatch,
} from './sourcePreferenceProbes';
import {
  calculateIPadScore,
  detectIPadDevice,
  hasFastClearSource,
  isSuccessfulProbeResult,
  type PreferenceOptions,
  PREFERRED_SOURCE_KEYS,
  PREFERRED_SOURCE_NAMES,
  selectBestSource,
  sortSourcesByPriority,
  type SpeedTestProgress,
} from './sourcePreferenceScoring';
import { createSourceHistoryLookup } from './sourceSpeedHistory';

/** 移动端按延迟排序时，历史易卡源 / 历史流畅源的等效延迟修正（ms） */
const BAD_HISTORY_PING_PENALTY_MS = 1500;
const GOOD_HISTORY_PING_BONUS_MS = 100;

export { PREFERRED_SOURCE_KEYS, PREFERRED_SOURCE_NAMES, sortSourcesByPriority };

/**
 * 播放源优选函数（针对 iPad 与移动端做轻量级分层策略）
 */
export async function preferBestSource(
  sources: SearchResult[],
  options: PreferenceOptions,
): Promise<SearchResult> {
  const { deviceInfo, setSpeedTestProgress, episodeIndex = 0 } = options;
  const { isMobile } = deviceInfo;

  if (sources.length === 0) {
    throw new Error('没有可用的播放源');
  }
  if (sources.length === 1) return sources[0];

  try {
    if (detectIPadDevice(deviceInfo)) {
      return await iPadLightweightPreference(
        sources,
        setSpeedTestProgress,
        episodeIndex,
      );
    }

    if (isMobile) {
      return await lightweightPreference(
        sources,
        setSpeedTestProgress,
        episodeIndex,
      );
    }

    return await fullSpeedTest(sources, setSpeedTestProgress, episodeIndex);
  } finally {
    setSpeedTestProgress(null);
  }
}

/**
 * 轻量级优选：先做 CORS HEAD 连通性筛选，再在多可用源间进行轻量分片测速（不创建 video/HLS 实例）
 */
export async function lightweightPreference(
  sources: SearchResult[],
  setSpeedTestProgress: (progress: SpeedTestProgress | null) => void,
  episodeIndex = 0,
): Promise<SearchResult> {
  if (sources.length === 0) {
    throw new Error('没有可用的播放源');
  }
  if (sources.length === 1) return sources[0];

  try {
    const results = await probeSourcesInBatches(
      sources,
      setSpeedTestProgress,
      episodeIndex,
    );

    const history = createSourceHistoryLookup();
    const effectivePing = (r: { source: SearchResult; pingTime: number }) => {
      const grade = history.getGrade(r.source.source);
      if (grade === 'bad') return r.pingTime + BAD_HISTORY_PING_PENALTY_MS;
      if (grade === 'good') return r.pingTime - GOOD_HISTORY_PING_BONUS_MS;
      return r.pingTime;
    };
    const availableResults = results
      .filter((r) => r.available)
      .sort((a, b) => effectivePing(a) - effectivePing(b));

    if (availableResults.length === 0) {
      console.warn('所有源都不可用，返回第一个');
      return sources[0];
    }

    return await probeReachableCandidatesForBest(
      availableResults,
      episodeIndex,
      availableResults[0].source,
    );
  } finally {
    setSpeedTestProgress(null);
  }
}

async function progressiveSpeedTest(
  sources: SearchResult[],
  setSpeedTestProgress: (progress: SpeedTestProgress | null) => void,
  episodeIndex = 0,
): Promise<SearchResult> {
  const maxTestCount = 8;
  const sourcesToTest = sources.slice(0, maxTestCount);
  const totalCount = sourcesToTest.length;

  try {
    const firstBatchSources = sourcesToTest.slice(0, 3);
    const firstBatchResults = await testSourceBatch(
      firstBatchSources,
      totalCount,
      setSpeedTestProgress,
      'quick',
      episodeIndex,
    );

    const firstSuccessful = firstBatchResults.filter(isSuccessfulProbeResult);

    if (hasFastClearSource(firstSuccessful) && firstSuccessful.length > 0) {
      return selectBestSource(firstSuccessful);
    }

    const remainingSources = sourcesToTest.slice(3);
    if (remainingSources.length === 0) {
      if (firstSuccessful.length === 0) {
        return sources[0];
      }
      return selectBestSource(firstSuccessful);
    }

    const secondBatchResults = await testSourceBatch(
      remainingSources,
      totalCount,
      setSpeedTestProgress,
      'full',
      episodeIndex,
      firstBatchSources.length,
    );

    const allSuccessfulResults = [
      ...firstSuccessful,
      ...secondBatchResults.filter(isSuccessfulProbeResult),
    ];

    if (allSuccessfulResults.length === 0) {
      console.warn('所有播放源测速都失败，使用第一个播放源');
      return sources[0];
    }

    return selectBestSource(allSuccessfulResults);
  } finally {
    setSpeedTestProgress(null);
  }
}

async function iPadLightweightPreference(
  sources: SearchResult[],
  setSpeedTestProgress: (progress: SpeedTestProgress | null) => void,
  episodeIndex = 0,
): Promise<SearchResult> {
  try {
    const results = await runReachabilityProbeBatches(
      sources,
      setSpeedTestProgress,
      {
        episodeIndex,
        batchSize: 6,
        maxBatches: 1,
        timeoutMs: 2500,
        stopOnFirstAvailableBatch: false,
        logLabel: 'iPad轻量级测速',
      },
    );

    const history = createSourceHistoryLookup();
    const validResults = results
      .filter((result) => result.available)
      .map((result) => ({
        ...result,
        score: calculateIPadScore(result.source, result.pingTime, history),
      }))
      .sort((a, b) => b.score - a.score);

    if (validResults.length === 0) {
      console.warn('iPad测速：所有源都不可用，使用当前优先源排序兜底');
      return sortSourcesByPriority(sources)[0];
    }

    return await probeReachableCandidatesForBest(
      validResults,
      episodeIndex,
      validResults[0].source,
    );
  } finally {
    setSpeedTestProgress(null);
  }
}

/**
 * 完整测速（桌面设备）- 使用增量测速策略
 */
export async function fullSpeedTest(
  sources: SearchResult[],
  setSpeedTestProgress: (progress: SpeedTestProgress | null) => void,
  episodeIndex = 0,
): Promise<SearchResult> {
  return await progressiveSpeedTest(
    sources,
    setSpeedTestProgress,
    episodeIndex,
  );
}
