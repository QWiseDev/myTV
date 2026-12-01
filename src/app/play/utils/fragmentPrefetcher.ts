/**
 * 全源分级并发分片预取（含起播/拖动让路）
 *
 * hls.js 同一时刻只下载一个媒体分片。本模块在点播播放中提前并发下载
 * 「当前分片之后」的若干分片并缓存在内存，hls.js 请求到这些分片时由自定义 loader
 * 直接从缓存交付（见 hlsAdFilterLoader）：
 * - 快源 / 普通源：1 路流水线预取（总连接 = 2），消除分片间 TTFB 空窗、抗单分片回源抖动；
 * - 慢源 / 历史慢源：2 路并发；极慢源 / 强力模式：桌面 3 路、移动端 2 路；
 * - 起播首片与拖动到未缓冲区域后的首片期间暂停预取，把全部带宽让给当前急需出画的分片；
 * - 仅点播（非直播）、非 byte-range 分片；省流策略、系统省流、内存压力下关闭；
 * - 下载失败时 loader 回退到 hls.js 原生加载，不影响原有重试/切源逻辑。
 */

import { getForwardBufferedSeconds, readNetworkHint } from './dynamicBuffer';
import {
  fetchFragmentWithStallWatchdog,
  isFragmentStallError,
} from './fragmentFetch';

export type PrefetchSpeedTier = 'fast' | 'normal' | 'slow' | 'very_slow';
export type PrefetchMemoryPressure = 'low' | 'medium' | 'high' | 'critical';
export type PrefetchStrategy = 'auto' | 'aggressive' | 'balanced';

export interface PrefetchSignals {
  speedTier: PrefetchSpeedTier;
  memoryPressure: PrefetchMemoryPressure;
  strategy?: PrefetchStrategy;
}

export interface PrefetchedFragment {
  url: string;
  data: ArrayBuffer;
  bytes: number;
  /** performance.now() 口径的真实网络时间点，用于向 hls.js 报告准确测速 */
  startedAt: number;
  firstByteAt: number;
  endAt: number;
}

export interface PrefetchClaimProgress {
  status: 'loading' | 'done' | 'error';
  startedAt: number;
  firstByteAt: number;
  lastProgressAt: number;
  receivedBytes: number;
}

export interface PrefetchClaim {
  promise: Promise<PrefetchedFragment>;
  /** loader 被 hls.js 中止时调用，放弃尚未完成的下载 */
  cancel: () => void;
  /** 可选：读取在途预取进度，用于 loader 决定是否发起对冲请求 */
  getProgress?: () => PrefetchClaimProgress;
}

export interface PrefetchFragmentLike {
  sn?: number | string;
  level?: number;
  url?: string;
  start?: number;
  duration?: number;
  type?: string;
  byteRange?: number[];
}

export interface PrefetchHlsLike {
  levels?: Array<{
    height?: number;
    details?: {
      live?: boolean;
      fragments?: PrefetchFragmentLike[];
    } | null;
  }>;
  config?: {
    maxBufferLength?: number;
    fragLoadPolicy?: { default?: { maxLoadTimeMs?: number } };
  };
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  off?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface FragmentPrefetcherOptions {
  isMobile: boolean;
  getSignals: () => PrefetchSignals | null | undefined;
  /** attach 时调用一次：持久化历史表明该源偏慢时，首片即开启预取 */
  isHistoricallySlow?: () => boolean;
  /** 发起请求前改写 URL（如追加防盗链参数），与 loader 保持一致 */
  resolveUrl?: (url: string) => string;
  onActivate?: (concurrency: number) => void;
  fetchImpl?: typeof fetch;
  perfNow?: () => number;
  /** 预取单分片连续无进展超时（毫秒），默认普通 6000ms / 慢源 8000ms */
  noProgressTimeoutMs?: number;
}

export interface FragmentPrefetcherStats {
  active: boolean;
  yielding: boolean;
  concurrency: number;
  adaptiveCap: number;
  started: number;
  hits: number;
  failed: number;
  stalls: number;
  discarded: number;
  cachedBytes: number;
  pending: number;
}

export interface FragmentPrefetcher {
  attach: (
    hls: PrefetchHlsLike | null | undefined,
    media?: HTMLMediaElement | null,
  ) => void;
  detach: () => void;
  claim: (url: string | undefined | null) => PrefetchClaim | null;
  /** 当起播/拖动后的紧急首片已收到首字节进展时调用，已知慢源可提前结束让路 */
  notifyUrgentProgress?: (sn?: number) => void;
  getStats: () => FragmentPrefetcherStats;
  dispose: () => void;
}

const HLS_FRAG_LOADING = 'hlsFragLoading';
const HLS_FRAG_LOADED = 'hlsFragLoaded';
const HLS_DESTROYING = 'hlsDestroying';
const DESKTOP_BYTE_BUDGET = 120 * 1000 * 1000;
const MOBILE_BYTE_BUDGET = 40 * 1000 * 1000;
const DEFAULT_PREFETCH_TIMEOUT_MS = 45_000;
const NORMAL_NO_PROGRESS_TIMEOUT_MS = 6_000;
const SLOW_NO_PROGRESS_TIMEOUT_MS = 8_000;
const ADAPTIVE_CAP_COOLDOWN_MS = 60_000;
/** 超出 hls 前向缓冲目标的额外预取余量（秒） */
const HORIZON_SLACK_SECONDS = 10;
/** 起播或拖动后，前向缓冲达到该阈值即视为安全，无需再让路 */
const MIN_YIELD_BUFFER_SECONDS = 3;

interface PrefetchEntry {
  url: string;
  sn: number;
  level: number;
  concurrencyAtStart: number;
  controller: AbortController;
  status: 'loading' | 'done' | 'error';
  slotReleased: boolean;
  data: ArrayBuffer | null;
  bytes: number;
  receivedBytes: number;
  startedAt: number;
  firstByteAt: number;
  lastProgressAt: number;
  endAt: number;
  error: unknown;
  settled: Promise<void>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null;
}

function hasByteRange(frag: PrefetchFragmentLike): boolean {
  const range = frag.byteRange;
  return Array.isArray(range) && range.length === 2 && range[1] > range[0];
}

function isRangeBuffered(
  media: HTMLMediaElement | null | undefined,
  start: number,
  end: number,
): boolean {
  if (!media?.buffered) return false;
  try {
    for (let i = 0; i < media.buffered.length; i += 1) {
      if (
        media.buffered.start(i) <= start + 0.05 &&
        media.buffered.end(i) >= end - 0.05
      ) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * 根据测速档位与环境决定预取并发数；0 表示关闭。
 * - 省流/内存压力/系统省流 -> 0
 * - 快源/普通源 -> 1（流水线预取下一片）
 * - 慢源/历史慢源 -> 2
 * - 极慢源/强力模式 -> 桌面最高 4（受自适应拥塞上限约束）、移动 2
 */
export function resolvePrefetchConcurrency(
  signals: PrefetchSignals | null | undefined,
  options: {
    isMobile: boolean;
    historicallySlow?: boolean;
    saveData?: boolean;
    adaptiveCap?: number;
  },
): number {
  if (options.saveData) return 0;
  if (!signals) return options.historicallySlow ? 2 : 1;
  if (signals.memoryPressure !== 'low') return 0;
  if (signals.strategy === 'balanced') return 0;

  const baseCap = options.isMobile ? 2 : 4;
  const cap =
    typeof options.adaptiveCap === 'number' && options.adaptiveCap >= 1
      ? Math.min(baseCap, Math.floor(options.adaptiveCap))
      : baseCap;
  if (signals.strategy === 'aggressive' || signals.speedTier === 'very_slow') {
    return cap;
  }
  if (signals.speedTier === 'slow' || options.historicallySlow) {
    return Math.min(2, cap);
  }
  return 1;
}

export function createFragmentPrefetcher(
  options: FragmentPrefetcherOptions,
): FragmentPrefetcher {
  const perfNow =
    options.perfNow ??
    (() =>
      typeof performance !== 'undefined' ? performance.now() : Date.now());
  const fetchImpl =
    options.fetchImpl ??
    (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
  const byteBudget = options.isMobile
    ? MOBILE_BYTE_BUDGET
    : DESKTOP_BYTE_BUDGET;
  const maxDesktopOrMobileCap = options.isMobile ? 2 : 4;

  const entries = new Map<string, PrefetchEntry>();
  let hls: PrefetchHlsLike | null = null;
  let media: HTMLMediaElement | null = null;
  let unbind: (() => void) | null = null;
  let disposed = false;
  let activated = false;
  let historicallySlow = false;
  let concurrency = 0;
  let slowFloor = 0;
  let adaptiveCap = maxDesktopOrMobileCap;
  let adaptiveCapResetAt = 0;
  let consecutiveHighConcurrencyStalls = 0;
  const throughputByConcurrency = new Map<
    number,
    { ewmaAggBps: number; samples: number }
  >();
  let yieldingForUrgentFrag = true;
  let activeDownloads = 0;
  let currentSn: number | null = null;
  let currentLevel: number | null = null;
  const stats = { started: 0, hits: 0, failed: 0, stalls: 0, discarded: 0 };

  const hasHealthyForwardBuffer = () =>
    Boolean(
      media && getForwardBufferedSeconds(media) >= MIN_YIELD_BUFFER_SECONDS,
    );

  const releaseDownloadSlot = (entry: PrefetchEntry) => {
    if (entry.slotReleased) return;
    entry.slotReleased = true;
    activeDownloads = Math.max(0, activeDownloads - 1);
  };

  const discardEntry = (entry: PrefetchEntry) => {
    entries.delete(entry.url);
    if (entry.status === 'error') return;
    if (entry.status === 'loading') {
      entry.controller.abort();
      releaseDownloadSlot(entry);
    }
    stats.discarded += 1;
  };

  const clearAll = () => {
    for (const entry of Array.from(entries.values())) {
      discardEntry(entry);
    }
  };

  const cachedBytes = () => {
    let total = 0;
    entries.forEach((entry) => {
      total += entry.bytes;
    });
    return total;
  };

  const stepDownAdaptiveCap = (targetCap: number) => {
    const nextCap = Math.max(2, Math.min(maxDesktopOrMobileCap, targetCap));
    if (nextCap < adaptiveCap) {
      adaptiveCap = nextCap;
      slowFloor = Math.min(slowFloor, adaptiveCap);
      adaptiveCapResetAt = perfNow() + ADAPTIVE_CAP_COOLDOWN_MS;
    }
  };

  const recordThroughputSample = (entry: PrefetchEntry) => {
    const durationMs = Math.max(1, entry.endAt - entry.startedAt);
    if (entry.bytes <= 0) return;
    const level = Math.max(1, entry.concurrencyAtStart);
    // 估算当前并发度下的等效总吞吐（单分片速率 × 同时在途并发数）
    const aggBps = (entry.bytes * 8000 * level) / durationMs;
    const prev = throughputByConcurrency.get(level);
    const nextEwma = prev ? prev.ewmaAggBps * 0.65 + aggBps * 0.35 : aggBps;
    const nextSamples = (prev?.samples ?? 0) + 1;
    throughputByConcurrency.set(level, {
      ewmaAggBps: nextEwma,
      samples: nextSamples,
    });

    // 拥塞回退：当高并发（>=3）累计 >=3 个样本且等效总吞吐反比低一档低 >15%，自动降档
    if (level >= 3 && nextSamples >= 3) {
      const lower = throughputByConcurrency.get(level - 1);
      if (lower && lower.samples >= 2 && nextEwma < lower.ewmaAggBps * 0.85) {
        stepDownAdaptiveCap(level - 1);
      }
    }
  };

  const refreshConcurrency = () => {
    const currentNow = perfNow();
    if (adaptiveCapResetAt > 0 && currentNow >= adaptiveCapResetAt) {
      adaptiveCap = maxDesktopOrMobileCap;
      adaptiveCapResetAt = 0;
    }
    const signals = options.getSignals();
    const next = resolvePrefetchConcurrency(signals, {
      isMobile: options.isMobile,
      historicallySlow,
      saveData: readNetworkHint().saveData,
      adaptiveCap,
    });
    if (next <= 0) {
      concurrency = 0;
      return 0;
    }

    const isSlowSignal =
      historicallySlow ||
      signals?.speedTier === 'slow' ||
      signals?.speedTier === 'very_slow';
    if (isSlowSignal) {
      // 慢源提档后保留并发下限，避免并发期间单片测速波动引起档位来回振荡
      slowFloor = Math.min(adaptiveCap, Math.max(slowFloor, next));
    }
    const target = Math.min(adaptiveCap, Math.max(next, slowFloor));
    if (!activated) {
      activated = true;
      options.onActivate?.(target);
    }
    concurrency = target;
    return concurrency;
  };

  const startDownload = (
    frag: PrefetchFragmentLike & { url: string; sn: number },
  ) => {
    if (!fetchImpl) return;
    const controller = new AbortController();
    const startedAt = perfNow();
    const signals = options.getSignals();
    const isSlowTier =
      historicallySlow ||
      signals?.speedTier === 'slow' ||
      signals?.speedTier === 'very_slow';
    const noProgressTimeoutMs =
      typeof options.noProgressTimeoutMs === 'number'
        ? options.noProgressTimeoutMs
        : isSlowTier
          ? SLOW_NO_PROGRESS_TIMEOUT_MS
          : NORMAL_NO_PROGRESS_TIMEOUT_MS;
    const maxLoadTimeMs = Math.min(
      hls?.config?.fragLoadPolicy?.default?.maxLoadTimeMs ??
        DEFAULT_PREFETCH_TIMEOUT_MS,
      DEFAULT_PREFETCH_TIMEOUT_MS,
    );

    const entry: PrefetchEntry = {
      url: frag.url,
      sn: frag.sn,
      level: typeof frag.level === 'number' ? frag.level : 0,
      concurrencyAtStart: Math.max(1, concurrency),
      controller,
      status: 'loading',
      slotReleased: false,
      data: null,
      bytes: 0,
      receivedBytes: 0,
      startedAt,
      firstByteAt: 0,
      lastProgressAt: startedAt,
      endAt: 0,
      error: null,
      settled: Promise.resolve(),
    };
    const requestUrl = options.resolveUrl
      ? options.resolveUrl(frag.url)
      : frag.url;

    activeDownloads += 1;
    stats.started += 1;
    entries.set(entry.url, entry);

    entry.settled = fetchFragmentWithStallWatchdog(requestUrl, {
      fetchImpl,
      signal: controller.signal,
      noProgressTimeoutMs,
      maxLoadTimeMs,
      perfNow,
      mode: 'cors',
      credentials: 'same-origin',
      onFirstByte: (at) => {
        entry.firstByteAt = at;
        entry.lastProgressAt = at;
      },
      onProgress: (loadedBytes, at) => {
        entry.receivedBytes = loadedBytes;
        entry.lastProgressAt = at;
      },
    })
      .then((result) => {
        entry.data = result.data;
        entry.bytes = result.bytes;
        entry.receivedBytes = result.bytes;
        entry.firstByteAt = result.firstByteAt;
        entry.endAt = result.endAt;
        entry.lastProgressAt = result.endAt;
        entry.status = 'done';
        consecutiveHighConcurrencyStalls = 0;
        recordThroughputSample(entry);
      })
      .catch((error: unknown) => {
        entry.status = 'error';
        entry.error = error;
        entry.data = null;
        entry.bytes = 0;
        const stalled = isFragmentStallError(error);
        if (stalled) {
          stats.stalls += 1;
          if (entry.concurrencyAtStart >= 3) {
            consecutiveHighConcurrencyStalls += 1;
            if (consecutiveHighConcurrencyStalls >= 2) {
              consecutiveHighConcurrencyStalls = 0;
              stepDownAdaptiveCap(entry.concurrencyAtStart - 1);
            }
          }
        }
        if (entries.get(entry.url) === entry) {
          // 失败条目随预取窗口淘汰，避免空出的下载槽立即重试同一分片。
          stats.failed += 1;
        }
      })
      .finally(() => {
        releaseDownloadSlot(entry);
        if (!disposed && hls) {
          schedule();
        }
      });
  };

  function schedule() {
    if (
      disposed ||
      !hls ||
      yieldingForUrgentFrag ||
      currentSn === null ||
      currentLevel === null
    ) {
      return;
    }
    if (refreshConcurrency() <= 0) return;

    const details = hls.levels?.[currentLevel]?.details;
    const fragments = details?.fragments;
    if (!details || details.live || !fragments || fragments.length === 0) {
      return;
    }
    const firstSn = fragments[0]?.sn;
    let currentIndex = typeof firstSn === 'number' ? currentSn - firstSn : -1;
    if (
      currentIndex < 0 ||
      currentIndex >= fragments.length ||
      fragments[currentIndex]?.sn !== currentSn
    ) {
      currentIndex = fragments.findIndex((f) => f?.sn === currentSn);
    }
    if (currentIndex < 0) return;

    const maxBufferLength =
      typeof hls.config?.maxBufferLength === 'number'
        ? hls.config.maxBufferLength
        : 60;
    const position =
      media && Number.isFinite(media.currentTime) ? media.currentTime : 0;
    const horizon = position + maxBufferLength + HORIZON_SLACK_SECONDS;
    const lookahead = concurrency + 1;

    for (
      let i = currentIndex + 1;
      i <= currentIndex + lookahead && i < fragments.length;
      i += 1
    ) {
      if (activeDownloads >= concurrency) break;
      if (cachedBytes() >= byteBudget) break;
      const frag = fragments[i];
      if (
        !frag ||
        typeof frag.url !== 'string' ||
        typeof frag.sn !== 'number'
      ) {
        continue;
      }
      if (entries.has(frag.url) || hasByteRange(frag)) continue;
      const start = typeof frag.start === 'number' ? frag.start : 0;
      const duration = typeof frag.duration === 'number' ? frag.duration : 0;
      if (start > horizon) break;
      if (isRangeBuffered(media, start, start + duration)) continue;
      startDownload({ ...frag, url: frag.url, sn: frag.sn });
    }
  }

  const onSeeking = () => {
    if (disposed) return;
    if (!hasHealthyForwardBuffer()) {
      yieldingForUrgentFrag = true;
      clearAll();
    }
  };

  const onFragLoading = (_event: unknown, data: unknown) => {
    if (disposed) return;
    const frag = asRecord(asRecord(data)?.frag);
    if (!frag) return;
    if (typeof frag.type === 'string' && frag.type !== 'main') return;
    if (typeof frag.sn !== 'number') return;
    const prevSn = currentSn;
    const isNonSequentialJump =
      prevSn !== null && (frag.sn < prevSn || frag.sn > prevSn + 1);
    currentSn = frag.sn;
    currentLevel = typeof frag.level === 'number' ? frag.level : 0;

    // 丢弃已越过、跨码率或因跳转远离当前位置的预取
    const upperSn = currentSn + Math.max(6, concurrency + 3);
    for (const entry of Array.from(entries.values())) {
      if (
        entry.level !== currentLevel ||
        entry.sn < currentSn ||
        entry.sn > upperSn
      ) {
        discardEntry(entry);
      }
    }

    // 拖动跳转到未缓冲区间时，先让路给目标首片，避免与其争抢带宽
    if (isNonSequentialJump && !hasHealthyForwardBuffer()) {
      yieldingForUrgentFrag = true;
      return;
    }

    if (yieldingForUrgentFrag) {
      if (hasHealthyForwardBuffer()) {
        yieldingForUrgentFrag = false;
      } else {
        return;
      }
    }

    schedule();
  };

  const onFragLoaded = (_event: unknown, data: unknown) => {
    if (disposed) return;
    const record = asRecord(data);
    const frag = asRecord(record?.frag);
    if (!frag) return;
    if (typeof frag.type === 'string' && frag.type !== 'main') return;
    if (typeof frag.sn !== 'number') return;
    const fragStats = asRecord(frag.stats) ?? asRecord(record?.stats);
    if (fragStats?.aborted === true) return;

    // 起播或拖动后的首个紧急分片已下载完成，解除让路状态，下一片立即开启并发预取
    yieldingForUrgentFrag = false;
  };

  const detach = () => {
    unbind?.();
    unbind = null;
    clearAll();
    hls = null;
    media = null;
    currentSn = null;
    currentLevel = null;
    slowFloor = 0;
    adaptiveCap = maxDesktopOrMobileCap;
    adaptiveCapResetAt = 0;
    consecutiveHighConcurrencyStalls = 0;
    throughputByConcurrency.clear();
    yieldingForUrgentFrag = true;
  };

  const attach = (
    nextHls: PrefetchHlsLike | null | undefined,
    nextMedia?: HTMLMediaElement | null,
  ) => {
    if (disposed) return;
    detach();
    if (!nextHls) return;
    hls = nextHls;
    media = nextMedia ?? null;
    activated = false;
    concurrency = 0;
    slowFloor = 0;
    adaptiveCap = maxDesktopOrMobileCap;
    adaptiveCapResetAt = 0;
    consecutiveHighConcurrencyStalls = 0;
    throughputByConcurrency.clear();
    yieldingForUrgentFrag = !hasHealthyForwardBuffer();
    try {
      historicallySlow = options.isHistoricallySlow?.() === true;
    } catch {
      historicallySlow = false;
    }

    const cleanups: Array<() => void> = [];
    if (typeof nextHls.on === 'function') {
      const instance = nextHls;
      const onDestroying = () => {
        if (hls === instance) detach();
      };
      instance.on?.(HLS_FRAG_LOADING, onFragLoading);
      instance.on?.(HLS_FRAG_LOADED, onFragLoaded);
      instance.on?.(HLS_DESTROYING, onDestroying);
      cleanups.push(() => {
        instance.off?.(HLS_FRAG_LOADING, onFragLoading);
        instance.off?.(HLS_FRAG_LOADED, onFragLoaded);
        instance.off?.(HLS_DESTROYING, onDestroying);
      });
    }
    if (media && typeof media.addEventListener === 'function') {
      const targetMedia = media;
      targetMedia.addEventListener('seeking', onSeeking);
      cleanups.push(() => {
        targetMedia.removeEventListener('seeking', onSeeking);
      });
    }
    unbind = () => {
      for (const fn of cleanups) fn();
    };
  };

  /**
   * 已知慢源（历史慢源 / slow / very_slow / 强力模式）在起播或拖动后的首片拿到首字节进展后，
   * 立即提前解除让路开启并发预取，避免单连接限速源在首片播完瞬间二次卡顿。
   */
  const notifyUrgentProgress = (sn?: number) => {
    if (disposed || !hls || !yieldingForUrgentFrag) return;
    if (typeof sn === 'number' && currentSn !== null && sn !== currentSn) {
      return;
    }
    const signals = options.getSignals();
    const isSlowSource =
      historicallySlow ||
      signals?.speedTier === 'slow' ||
      signals?.speedTier === 'very_slow' ||
      signals?.strategy === 'aggressive';
    if (!isSlowSource) return;

    yieldingForUrgentFrag = false;
    schedule();
  };

  const claim = (url: string | undefined | null): PrefetchClaim | null => {
    if (disposed || !url) return null;
    const entry = entries.get(url);
    if (!entry || entry.status === 'error') return null;
    entries.delete(url);
    stats.hits += 1;

    const promise = entry.settled.then(() => {
      if (entry.status === 'done' && entry.data) {
        return {
          url: entry.url,
          data: entry.data,
          bytes: entry.bytes,
          startedAt: entry.startedAt,
          firstByteAt: Math.max(entry.firstByteAt, entry.startedAt),
          endAt: Math.max(entry.endAt, entry.firstByteAt, entry.startedAt),
        };
      }
      throw entry.error instanceof Error
        ? entry.error
        : new Error('prefetch failed');
    });

    return {
      promise,
      cancel: () => {
        if (entry.status === 'loading') {
          entry.controller.abort();
        }
      },
      getProgress: () => ({
        status: entry.status,
        startedAt: entry.startedAt,
        firstByteAt: entry.firstByteAt,
        lastProgressAt: entry.lastProgressAt,
        receivedBytes: entry.receivedBytes,
      }),
    };
  };

  return {
    attach,
    detach,
    claim,
    notifyUrgentProgress,
    getStats: () => ({
      active: activated && concurrency > 0 && !yieldingForUrgentFrag,
      yielding: yieldingForUrgentFrag,
      concurrency,
      adaptiveCap,
      ...stats,
      cachedBytes: cachedBytes(),
      pending: activeDownloads,
    }),
    dispose: () => {
      if (disposed) return;
      detach();
      disposed = true;
    },
  };
}
