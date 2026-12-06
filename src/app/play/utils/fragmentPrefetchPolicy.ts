import { readNetworkHint } from './playbackPrimitives';

export type PrefetchSpeedTier = 'fast' | 'normal' | 'slow' | 'very_slow';
export type PrefetchMemoryPressure = 'low' | 'medium' | 'high' | 'critical';
export type PrefetchStrategy = 'auto' | 'aggressive' | 'balanced';

export interface PrefetchSignals {
  speedTier: PrefetchSpeedTier;
  memoryPressure: PrefetchMemoryPressure;
  strategy?: PrefetchStrategy;
}

export interface PrefetchFragmentLike {
  url?: string;
  sn?: number | string;
  level?: number;
  start?: number;
  duration?: number;
  type?: string;
  byteRange?: number[];
}

const ADAPTIVE_CAP_COOLDOWN_MS = 60_000;

export function hasByteRange(frag: PrefetchFragmentLike): boolean {
  const range = frag.byteRange;
  return Array.isArray(range) && range.length === 2 && range[1] > range[0];
}

export function isRangeBuffered(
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

export function findCurrentFragmentIndex(
  fragments: PrefetchFragmentLike[],
  currentSn: number,
): number {
  const firstSn = fragments[0]?.sn;
  let currentIndex = typeof firstSn === 'number' ? currentSn - firstSn : -1;
  if (
    currentIndex < 0 ||
    currentIndex >= fragments.length ||
    fragments[currentIndex]?.sn !== currentSn
  ) {
    currentIndex = fragments.findIndex((f) => f?.sn === currentSn);
  }
  return currentIndex;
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

/**
 * 预取并发自适应与拥塞回退控制器：
 * 管理慢源并发下限（防振荡）、各并发档位等效吞吐 EWMA 对比与连续高并发停滞降档。
 */
export function createAdaptiveConcurrencyController(deps: {
  isMobile: boolean;
  perfNow: () => number;
  getSignals: () => PrefetchSignals | null | undefined;
  isHistoricallySlow: () => boolean;
  onActivate?: (concurrency: number) => void;
}) {
  const maxCap = deps.isMobile ? 2 : 4;
  let activated = false;
  let concurrency = 0;
  let slowFloor = 0;
  let adaptiveCap = maxCap;
  let adaptiveCapResetAt = 0;
  let consecutiveHighConcurrencyStalls = 0;
  const throughputByConcurrency = new Map<
    number,
    { ewmaAggBps: number; samples: number }
  >();

  const stepDownAdaptiveCap = (targetCap: number) => {
    const nextCap = Math.max(2, Math.min(maxCap, targetCap));
    if (nextCap < adaptiveCap) {
      adaptiveCap = nextCap;
      slowFloor = Math.min(slowFloor, adaptiveCap);
      adaptiveCapResetAt = deps.perfNow() + ADAPTIVE_CAP_COOLDOWN_MS;
    }
  };

  return {
    get concurrency() {
      return concurrency;
    },
    get adaptiveCap() {
      return adaptiveCap;
    },
    get activated() {
      return activated;
    },
    reset(clearActivated = false) {
      if (clearActivated) {
        activated = false;
        concurrency = 0;
      }
      slowFloor = 0;
      adaptiveCap = maxCap;
      adaptiveCapResetAt = 0;
      consecutiveHighConcurrencyStalls = 0;
      throughputByConcurrency.clear();
    },
    refresh(): number {
      const currentNow = deps.perfNow();
      if (adaptiveCapResetAt > 0 && currentNow >= adaptiveCapResetAt) {
        adaptiveCap = maxCap;
        adaptiveCapResetAt = 0;
      }
      const signals = deps.getSignals();
      const historicallySlow = deps.isHistoricallySlow();
      const next = resolvePrefetchConcurrency(signals, {
        isMobile: deps.isMobile,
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
        slowFloor = Math.min(adaptiveCap, Math.max(slowFloor, next));
      }
      const target = Math.min(adaptiveCap, Math.max(next, slowFloor));
      if (!activated) {
        activated = true;
        deps.onActivate?.(target);
      }
      concurrency = target;
      return concurrency;
    },
    recordSuccess(
      bytes: number,
      durationMs: number,
      concurrencyAtStart: number,
    ) {
      consecutiveHighConcurrencyStalls = 0;
      if (bytes <= 0) return;
      const level = Math.max(1, concurrencyAtStart);
      const aggBps = (bytes * 8000 * level) / Math.max(1, durationMs);
      const prev = throughputByConcurrency.get(level);
      const nextEwma = prev ? prev.ewmaAggBps * 0.65 + aggBps * 0.35 : aggBps;
      const nextSamples = (prev?.samples ?? 0) + 1;
      throughputByConcurrency.set(level, {
        ewmaAggBps: nextEwma,
        samples: nextSamples,
      });

      if (level >= 3 && nextSamples >= 3) {
        const lower = throughputByConcurrency.get(level - 1);
        if (lower && lower.samples >= 2 && nextEwma < lower.ewmaAggBps * 0.85) {
          stepDownAdaptiveCap(level - 1);
        }
      }
    },
    recordStall(concurrencyAtStart: number) {
      if (concurrencyAtStart >= 3) {
        consecutiveHighConcurrencyStalls += 1;
        if (consecutiveHighConcurrencyStalls >= 2) {
          consecutiveHighConcurrencyStalls = 0;
          stepDownAdaptiveCap(concurrencyAtStart - 1);
        }
      }
    },
  };
}
