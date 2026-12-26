import { getOptimalProbeConcurrency } from '@/lib/media/m3u8-probe';
import type { SearchResult } from '@/lib/types';
import { getVideoResolutionFromM3u8 } from '@/lib/utils';

import {
  isSuccessfulProbeResult,
  pickProbeEpisodeUrl,
  type ReachabilityProbeItem,
  selectBestSource,
  type SpeedBatchResultItem,
  type SpeedTestProgress,
} from './sourcePreferenceScoring';

/** 轻量级优选的批次大小与最大批次数（最多探测 15 个源） */
const LIGHTWEIGHT_BATCH_SIZE = 5;
const LIGHTWEIGHT_MAX_BATCHES = 3;

function createTimeoutSignal(timeoutMs: number): {
  signal?: AbortSignal;
  clear: () => void;
} {
  if (typeof AbortController === 'undefined') {
    return { clear: () => undefined };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  return {
    signal: controller.signal,
    clear: () => clearTimeout(timeoutId),
  };
}

/**
 * 轻量级连通性探测：必须以 cors 模式发出，才能反映「浏览器可播性」。
 */
async function probeSourceReachability(
  url: string,
  timeoutMs: number,
): Promise<{ available: boolean; pingTime: number }> {
  const startTime = performance.now();
  const timeout = createTimeoutSignal(timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      mode: 'cors',
      signal: timeout.signal,
    });
    const pingTime = Math.round(performance.now() - startTime);
    const available = response.ok || [405, 501].includes(response.status);
    return { available, pingTime };
  } finally {
    timeout.clear();
  }
}

/**
 * 统一的 CORS HEAD 连通性分批探测管道（移动端分批探测与 iPad 单批轻量探测共用）。
 */
export async function runReachabilityProbeBatches(
  sources: SearchResult[],
  setSpeedTestProgress: (progress: SpeedTestProgress | null) => void,
  options: {
    episodeIndex: number;
    batchSize: number;
    maxBatches: number;
    timeoutMs: number;
    stopOnFirstAvailableBatch: boolean;
    logLabel: string;
  },
): Promise<ReachabilityProbeItem[]> {
  const {
    episodeIndex,
    batchSize,
    maxBatches,
    timeoutMs,
    stopOnFirstAvailableBatch,
    logLabel,
  } = options;
  const all: ReachabilityProbeItem[] = [];
  const plannedTotal = Math.min(sources.length, batchSize * maxBatches);
  let completed = 0;

  for (let batchIndex = 0; batchIndex < maxBatches; batchIndex += 1) {
    const batchStart = batchIndex * batchSize;
    const batch = sources.slice(batchStart, batchStart + batchSize);
    if (batch.length === 0) break;

    const batchResults = await Promise.all(
      batch.map(async (source): Promise<ReachabilityProbeItem> => {
        const episodeUrl = pickProbeEpisodeUrl(source, episodeIndex);
        if (!episodeUrl) {
          completed += 1;
          setSpeedTestProgress({
            current: completed,
            total: plannedTotal,
            currentSource: source.source_name,
            result: '无有效地址',
          });
          return { source, pingTime: 9999, available: false };
        }

        try {
          const { available, pingTime } = await probeSourceReachability(
            episodeUrl,
            timeoutMs,
          );
          completed += 1;
          setSpeedTestProgress({
            current: completed,
            total: plannedTotal,
            currentSource: source.source_name,
            result: available ? `${Math.round(pingTime)}ms` : '连接失败',
          });
          return { source, pingTime: Math.round(pingTime), available };
        } catch (error) {
          console.warn(`${logLabel}失败: ${source.source_name}`, error);
          completed += 1;
          setSpeedTestProgress({
            current: completed,
            total: plannedTotal,
            currentSource: source.source_name,
            result: '连接失败',
          });
          return { source, pingTime: 9999, available: false };
        }
      }),
    );

    all.push(...batchResults);

    if (stopOnFirstAvailableBatch && all.some((r) => r.available)) {
      break;
    }
  }

  return all;
}

export async function probeSourcesInBatches(
  sources: SearchResult[],
  setSpeedTestProgress: (progress: SpeedTestProgress | null) => void,
  episodeIndex = 0,
): Promise<ReachabilityProbeItem[]> {
  return runReachabilityProbeBatches(sources, setSpeedTestProgress, {
    episodeIndex,
    batchSize: LIGHTWEIGHT_BATCH_SIZE,
    maxBatches: LIGHTWEIGHT_MAX_BATCHES,
    timeoutMs: 2000,
    stopOnFirstAvailableBatch: true,
    logLabel: '轻量级测速',
  });
}

/**
 * 移动端/iPad 通过 HEAD 筛出多个可用候选后，进一步对前列候选做轻量分片验活与真实测速；
 * 单个候选抛错时隔离降级，不中断整批优选。
 */
export async function probeReachableCandidatesForBest(
  candidates: Array<{ source: SearchResult; pingTime: number }>,
  episodeIndex: number,
  fallbackSource: SearchResult,
): Promise<SearchResult> {
  if (candidates.length <= 1) {
    return candidates[0]?.source ?? fallbackSource;
  }

  const topCandidates = candidates.slice(0, 4);
  const concurrency = Math.max(1, Math.min(2, getOptimalProbeConcurrency()));
  const tested: Array<SpeedBatchResultItem | null> = [];

  for (let i = 0; i < topCandidates.length; i += concurrency) {
    const batch = topCandidates.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map(async ({ source }): Promise<SpeedBatchResultItem | null> => {
        const episodeUrl = pickProbeEpisodeUrl(source, episodeIndex);
        if (!episodeUrl) return null;
        try {
          const testResult = await getVideoResolutionFromM3u8(
            episodeUrl,
            3000,
            {
              sourceKey: source.source,
              adFilterType: source.source,
              maxBytes: 128 * 1024,
            },
          );
          return { source, testResult };
        } catch (error) {
          console.warn(`候选分片验活失败: ${source.source_name}`, error);
          return null;
        }
      }),
    );
    tested.push(...batchResults);
  }

  const valid = tested.filter(isSuccessfulProbeResult);
  if (valid.length > 0) {
    return selectBestSource(valid);
  }
  return fallbackSource;
}

/**
 * 测试源批次（并发度下限钳制为 1，避免非法并发值导致死循环）
 */
export async function testSourceBatch(
  sources: SearchResult[],
  totalCount: number,
  setSpeedTestProgress: (progress: SpeedTestProgress | null) => void,
  mode: 'quick' | 'full',
  episodeIndex = 0,
  completedOffset = 0,
): Promise<Array<SpeedBatchResultItem | null>> {
  const concurrency = Math.max(
    1,
    Math.floor(getOptimalProbeConcurrency()) || 1,
  );
  const results: Array<SpeedBatchResultItem | null> = [];
  let completed = completedOffset;

  for (let i = 0; i < sources.length; i += concurrency) {
    const batch = sources.slice(i, i + concurrency);

    const batchResults = await Promise.all(
      batch.map(async (source) => {
        try {
          const episodeUrl = pickProbeEpisodeUrl(source, episodeIndex);
          if (!episodeUrl) {
            completed += 1;
            setSpeedTestProgress({
              current: Math.min(totalCount, completed),
              total: totalCount,
              currentSource: source.source_name,
              result: '无有效地址',
            });
            return null;
          }

          const timeout = mode === 'quick' ? 3000 : 5000;
          const testResult = await getVideoResolutionFromM3u8(
            episodeUrl,
            timeout,
            {
              sourceKey: source.source,
              adFilterType: source.source,
            },
          );

          completed += 1;
          setSpeedTestProgress({
            current: Math.min(totalCount, completed),
            total: totalCount,
            currentSource: source.source_name,
            result:
              testResult.success === false
                ? '测速失败'
                : `${testResult.quality} | ${testResult.loadSpeed} | ${testResult.pingTime}ms`,
          });

          return { source, testResult };
        } catch (error) {
          console.warn(`测速失败: ${source.source_name}`, error);

          completed += 1;
          setSpeedTestProgress({
            current: Math.min(totalCount, completed),
            total: totalCount,
            currentSource: source.source_name,
            result: '测速失败',
          });

          return null;
        }
      }),
    );

    results.push(...batchResults);

    if (i + concurrency < sources.length) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  return results;
}
