/**
 * 动态自适应缓冲控制器
 *
 * 根据实时分片下载速率、TTFB、卡顿状态、播放倍速、暂停状态与设备内存压力，
 * 动态调节 HLS.js 前向缓冲目标与超时策略：
 * - 源速度慢或波动时提前扩大预缓存窗口，降低弱源卡顿；
 * - 源快且稳定时保持适度缓冲，减少无效流量与内存占用；
 * - 内存受限或遭遇 MSE QuotaExceededError 时自动收紧上限。
 * - 会话测速与卡顿数据按源持久化（sourceSpeedHistory），供选源排序与热启动使用。
 */

import {
  bindDynamicBufferHlsEvents,
  type DynamicBufferHlsTelemetryState,
} from './dynamicBufferHls';
import {
  type BufferDeviceInfo,
  type BufferMemoryPressure,
  type BufferStrategy,
  clampBufferValue,
  classifySourceSpeedTier,
  computeDynamicBufferTarget,
  computeRebufferTargetSeconds,
  type DynamicBufferInput,
  type DynamicBufferPlan,
  formatThroughput,
  getForwardBufferedSeconds,
  getNavigatorConnection,
  getStrategyLabel,
  type NetworkHint,
  readBufferStrategyPreference,
  readNetworkHint,
  type RebufferTargetInput,
  saveBufferStrategyPreference,
  type SourceSpeedTier,
  type SpeedClassificationInput,
} from './dynamicBufferPolicy';
import { createRebufferHoldManager } from './dynamicBufferRebuffer';
import {
  clearDynamicBufferSpeedHints,
  createBufferSpeedTracker,
} from './dynamicBufferSpeedHints';
import {
  bindDynamicBufferMediaListeners,
  registerDynamicBufferSetting,
  updateDynamicBufferSettingTooltip,
} from './dynamicBufferUi';

export {
  classifySourceSpeedTier,
  clearDynamicBufferSpeedHints,
  computeDynamicBufferTarget,
  computeRebufferTargetSeconds,
  getForwardBufferedSeconds,
  readBufferStrategyPreference,
  readNetworkHint,
  saveBufferStrategyPreference,
};
export type {
  BufferDeviceInfo,
  BufferMemoryPressure,
  BufferStrategy,
  DynamicBufferInput,
  DynamicBufferPlan,
  NetworkHint,
  RebufferTargetInput,
  SourceSpeedTier,
  SpeedClassificationInput,
};

export interface DynamicBufferTelemetrySnapshot {
  strategy: BufferStrategy;
  speedTier: SourceSpeedTier;
  sampleCount: number;
  ewmaSpeedRatio: number | null;
  ewmaTtfbMs: number | null;
  ewmaBitrateBps: number | null;
  ewmaThroughputBps: number | null;
  recentStallsCount: number;
  stallBoostSeconds: number;
  isPaused: boolean;
  isLive: boolean;
  memoryPressure: BufferMemoryPressure;
  quotaCapSeconds: number | null;
  hasActiveProgress: boolean;
  rebufferHoldActive: boolean;
  plan: DynamicBufferPlan;
}

export interface DynamicBufferHlsConfigLike {
  maxBufferLength?: number;
  maxMaxBufferLength?: number;
  maxBufferSize?: number;
  backBufferLength?: number;
  fragLoadPolicy?: {
    default?: {
      maxTimeToFirstByteMs?: number;
      maxLoadTimeMs?: number;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface DynamicBufferHlsLike {
  config?: DynamicBufferHlsConfigLike;
  levels?: Array<{ height?: number; maxBitrate?: number; bitrate?: number }>;
  currentLevel?: number;
  loadLevel?: number;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  off?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface DynamicBufferSettingItem {
  name?: string;
  html?: string;
  tooltip?: string;
  width?: number;
  selector?: Array<{
    html: string;
    value: string;
    default?: boolean;
  }>;
  onSelect?: (item: { value?: unknown }) => string | void;
}

export interface DynamicBufferArtLike {
  video?: HTMLVideoElement | null;
  $video?: HTMLVideoElement | null;
  notice?: { show: string };
  setting?: {
    add?: (option: DynamicBufferSettingItem) => unknown;
    update?: (option: DynamicBufferSettingItem) => unknown;
    find?: (name: string) => { tooltip?: string } | null | undefined;
  };
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  off?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface InstallDynamicBufferOptions {
  deviceInfo: BufferDeviceInfo;
  getMemoryPressure?: () => BufferMemoryPressure;
  getSourceKey?: () => string;
  getStreamUrl?: () => string;
  hasAlternativeSource?: () => boolean;
  now?: () => number;
}

export interface DynamicBufferController {
  attachHls: (hls: DynamicBufferHlsLike | null | undefined) => void;
  setMemoryPressure: (pressure: BufferMemoryPressure) => void;
  setStrategy: (strategy: BufferStrategy) => void;
  getSnapshot: () => DynamicBufferTelemetrySnapshot;
  dispose: () => void;
}

const STALL_WINDOW_MS = 120_000;
const STALL_DEBOUNCE_MS = 1_500;
const STALL_DECAY_GRACE_MS = 45_000;
const STALL_DECAY_INTERVAL_MS = 15_000;
const STALL_DECAY_STEP_SECONDS = 5;
const MAX_STALL_BOOST_SECONDS = 90;
const IN_FLIGHT_WATCHDOG_INTERVAL_MS = 1_000;

function resolveArtVideo(
  art: DynamicBufferArtLike,
): HTMLVideoElement | null | undefined {
  return art.video || art.$video;
}

function getActiveHlsBitrate(
  hls: DynamicBufferHlsLike | null | undefined,
): number | null {
  if (!hls?.levels || hls.levels.length === 0) return null;
  const idx =
    typeof hls.loadLevel === 'number' && hls.loadLevel >= 0
      ? hls.loadLevel
      : typeof hls.currentLevel === 'number' && hls.currentLevel >= 0
        ? hls.currentLevel
        : -1;
  if (idx < 0 || !hls.levels[idx]) return null;
  const level = hls.levels[idx];
  const bitrate = level.maxBitrate || level.bitrate || 0;
  return bitrate > 0 ? bitrate : null;
}

function applyPlanToHlsConfig(
  hls: DynamicBufferHlsLike | null | undefined,
  plan: DynamicBufferPlan,
): void {
  const config = hls?.config;
  if (!config || typeof config !== 'object') return;

  if (config.maxBufferLength !== plan.maxBufferLength) {
    config.maxBufferLength = plan.maxBufferLength;
  }
  if (config.maxMaxBufferLength !== plan.maxMaxBufferLength) {
    config.maxMaxBufferLength = plan.maxMaxBufferLength;
  }
  if (config.maxBufferSize !== plan.maxBufferSize) {
    config.maxBufferSize = plan.maxBufferSize;
  }
  if (config.backBufferLength !== plan.backBufferLength) {
    config.backBufferLength = plan.backBufferLength;
  }

  const currentPolicy = config.fragLoadPolicy;
  const currentDefault = currentPolicy?.default;
  if (
    currentDefault &&
    typeof currentDefault === 'object' &&
    (currentDefault.maxTimeToFirstByteMs !== plan.maxTimeToFirstByteMs ||
      currentDefault.maxLoadTimeMs !== plan.maxLoadTimeMs)
  ) {
    config.fragLoadPolicy = {
      ...currentPolicy,
      default: {
        ...currentDefault,
        maxTimeToFirstByteMs: plan.maxTimeToFirstByteMs,
        maxLoadTimeMs: plan.maxLoadTimeMs,
      },
    };
  }
}

export function installDynamicBuffer(
  art: DynamicBufferArtLike,
  options: InstallDynamicBufferOptions,
): DynamicBufferController {
  const now = options.now ?? (() => Date.now());
  const deviceInfo = options.deviceInfo;
  const getSourceKey = options.getSourceKey;
  const getStreamUrl = options.getStreamUrl;
  const hasAlternativeSource = options.hasAlternativeSource;
  let memoryPressure: BufferMemoryPressure =
    options.getMemoryPressure?.() ?? 'low';
  let strategy: BufferStrategy = readBufferStrategyPreference();
  let disposed = false;

  let activeHls: DynamicBufferHlsLike | null = null;
  let unbindHlsEvents: (() => void) | null = null;
  let watchdogTimer: ReturnType<typeof setInterval> | null = null;

  // 每个 HLS 会话的实时网络与卡顿遥测（供 HLS 事件绑定模块共享读写）
  const telemetry: DynamicBufferHlsTelemetryState = {
    sampleCount: 0,
    realSampleCount: 0,
    ewmaSpeedRatio: null,
    ewmaTtfbMs: null,
    ewmaBitrateBps: null,
    ewmaThroughputBps: null,
    stallBoostSeconds: 0,
    inFlightFrag: null,
    inFlightSlowRatio: null,
    quotaCapSeconds: null,
    isLive: false,
    lastHistoryFlushAt: 0,
  };
  let recentStallTimestamps: number[] = [];
  let lastStallAt = 0;
  let lastDecayAt = 0;
  let hasRenderedPlayback = (resolveArtVideo(art)?.readyState ?? 0) >= 2;
  let slowNoticeShown = false;
  let switchHintShown = false;
  let lastTooltipText = '';

  const speedTracker = createBufferSpeedTracker({
    telemetry,
    now,
    getSourceKey,
    getStreamUrl,
    getPlaybackRate: () => resolveArtVideo(art)?.playbackRate ?? 1,
  });

  const pruneStalls = (currentNow: number) => {
    recentStallTimestamps = recentStallTimestamps.filter(
      (ts) => currentNow - ts <= STALL_WINDOW_MS,
    );
  };

  const syncWatchdog = () => {
    if (disposed) {
      if (watchdogTimer) {
        clearInterval(watchdogTimer);
        watchdogTimer = null;
      }
      return;
    }
    const needsWatchdog =
      Boolean(activeHls && typeof activeHls.on === 'function') &&
      (telemetry.inFlightFrag !== null || telemetry.stallBoostSeconds > 0);
    if (needsWatchdog && !watchdogTimer) {
      watchdogTimer = setInterval(
        runWatchdogTick,
        IN_FLIGHT_WATCHDOG_INTERVAL_MS,
      );
    } else if (!needsWatchdog && watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const updateSettingTooltip = (tooltip: string) => {
    if (disposed || tooltip === lastTooltipText) return;
    lastTooltipText = tooltip;
    updateDynamicBufferSettingTooltip(art, tooltip);
  };

  const buildPlan = (currentNow: number): DynamicBufferPlan => {
    pruneStalls(currentNow);
    const video = resolveArtVideo(art);
    const playbackRate = video?.playbackRate ?? 1;
    const isPaused = video?.paused ?? false;
    const networkHint = readNetworkHint();
    const speedTier = classifySourceSpeedTier({
      ewmaSpeedRatio: telemetry.ewmaSpeedRatio,
      inFlightSlowRatio: telemetry.inFlightSlowRatio,
      ewmaTtfbMs: telemetry.ewmaTtfbMs,
      recentStallsCount: recentStallTimestamps.length,
      playbackRate,
      sampleCount: telemetry.sampleCount,
      networkHint,
    });
    const estimatedBitrateBps =
      telemetry.ewmaBitrateBps ?? getActiveHlsBitrate(activeHls);

    return computeDynamicBufferTarget({
      strategy,
      deviceInfo,
      speedTier,
      playbackRate,
      isPaused,
      hasRenderedPlayback,
      sampleCount: telemetry.sampleCount,
      isLive: telemetry.isLive,
      stallBoostSeconds: telemetry.stallBoostSeconds,
      estimatedBitrateBps,
      memoryPressure,
      saveData: networkHint.saveData,
      quotaCapSeconds: telemetry.quotaCapSeconds,
    });
  };

  const rebuffer = createRebufferHoldManager({
    art,
    now,
    isDisposed: () => disposed,
    hasRenderedPlayback: () => hasRenderedPlayback,
    getStrategy: () => strategy,
    getMemoryPressure: () => memoryPressure,
    isLive: () => telemetry.isLive,
    getEwmaThroughputBps: () => telemetry.ewmaThroughputBps,
    resolveArtVideo,
    getForwardBufferedSeconds,
    formatThroughput,
    computeRebufferTargetSeconds,
    buildPlan,
    onRecompute: () => {
      recomputeAndApply();
    },
  });

  const resetSessionTelemetry = () => {
    rebuffer.cancelRebufferHold(false);
    rebuffer.clearBufferingNotice();
    telemetry.sampleCount = 0;
    telemetry.realSampleCount = 0;
    telemetry.ewmaSpeedRatio = null;
    telemetry.ewmaTtfbMs = null;
    telemetry.ewmaBitrateBps = null;
    telemetry.ewmaThroughputBps = null;
    telemetry.stallBoostSeconds = 0;
    telemetry.inFlightFrag = null;
    telemetry.inFlightSlowRatio = null;
    telemetry.quotaCapSeconds = null;
    telemetry.isLive = false;
    recentStallTimestamps = [];
    lastStallAt = 0;
    lastDecayAt = 0;
    hasRenderedPlayback = (resolveArtVideo(art)?.readyState ?? 0) >= 2;
    slowNoticeShown = false;
    switchHintShown = false;
    speedTracker.resetSession();
  };

  function recomputeAndApply(applyOpts?: { allowNotice?: boolean }) {
    if (disposed) return buildPlan(now());
    const currentNow = now();
    const plan = buildPlan(currentNow);

    applyPlanToHlsConfig(activeHls, plan);
    updateSettingTooltip(plan.tooltip);

    const video = resolveArtVideo(art);
    if (video) {
      const hint = readNetworkHint();
      const targetPreload =
        memoryPressure !== 'low' || strategy === 'balanced' || hint.saveData
          ? 'metadata'
          : 'auto';
      if (video.preload !== targetPreload) {
        try {
          video.preload = targetPreload;
        } catch {
          /* ignore */
        }
      }
    }

    if (
      applyOpts?.allowNotice &&
      hasRenderedPlayback &&
      memoryPressure === 'low' &&
      !telemetry.isLive &&
      !switchHintShown &&
      recentStallTimestamps.length >= 2 &&
      plan.speedTier === 'very_slow' &&
      art.notice &&
      hasAlternativeSource?.()
    ) {
      switchHintShown = true;
      slowNoticeShown = true;
      rebuffer.resetNoticeMarker();
      art.notice.show = '当前播放源持续卡顿，可点击右侧「换源」切换更流畅线路';
    } else if (
      applyOpts?.allowNotice &&
      strategy === 'auto' &&
      !slowNoticeShown &&
      hasRenderedPlayback &&
      memoryPressure === 'low' &&
      !telemetry.isLive &&
      (plan.speedTier === 'slow' || plan.speedTier === 'very_slow') &&
      art.notice &&
      !art.notice.show
    ) {
      slowNoticeShown = true;
      art.notice.show = `检测到当前源较慢，已自动加大预缓冲至 ${plan.maxBufferLength}s`;
    }

    rebuffer.releaseHoldIfDisallowed();
    syncWatchdog();
    return plan;
  }

  const recordStall = (boostSeconds: number, allowNotice: boolean) => {
    const currentNow = now();
    if (currentNow - lastStallAt >= STALL_DEBOUNCE_MS) {
      recentStallTimestamps.push(currentNow);
      telemetry.stallBoostSeconds = Math.min(
        MAX_STALL_BOOST_SECONDS,
        telemetry.stallBoostSeconds + boostSeconds,
      );
      lastStallAt = currentNow;
      lastDecayAt = currentNow;
      if (hasRenderedPlayback) {
        speedTracker.recordStall();
      }
      if (telemetry.ewmaSpeedRatio === null) {
        telemetry.ewmaSpeedRatio = 1.2;
      }
      speedTracker.persistSpeedHint(currentNow);
    }
    recomputeAndApply({ allowNotice });
  };

  function runWatchdogTick() {
    if (disposed) return;
    const currentNow = now();
    let changed = false;

    if (telemetry.inFlightFrag) {
      const elapsedMs = currentNow - telemetry.inFlightFrag.startedAt;
      const thresholdMs = Math.max(
        2500,
        telemetry.inFlightFrag.durationSec * 1000 * 0.65,
      );
      if (elapsedMs > thresholdMs) {
        const nextInFlightRatio = clampBufferValue(
          (telemetry.inFlightFrag.durationSec * 1000) / elapsedMs,
          0.1,
          2.5,
        );
        if (
          telemetry.inFlightSlowRatio === null ||
          nextInFlightRatio < telemetry.inFlightSlowRatio - 0.1
        ) {
          telemetry.inFlightSlowRatio = nextInFlightRatio;
          changed = true;
        }
      }
    }

    if (
      telemetry.stallBoostSeconds > 0 &&
      lastStallAt > 0 &&
      currentNow - lastStallAt > STALL_DECAY_GRACE_MS &&
      currentNow - lastDecayAt >= STALL_DECAY_INTERVAL_MS
    ) {
      telemetry.stallBoostSeconds = Math.max(
        0,
        telemetry.stallBoostSeconds - STALL_DECAY_STEP_SECONDS,
      );
      lastDecayAt = currentNow;
      changed = true;
    }

    if (changed) {
      recomputeAndApply({ allowNotice: true });
    } else {
      syncWatchdog();
    }
  }

  const detachHls = () => {
    speedTracker.flushHistory();
    rebuffer.cancelRebufferHold(false);
    rebuffer.clearBufferingNotice();
    unbindHlsEvents?.();
    unbindHlsEvents = null;
    activeHls = null;
    telemetry.inFlightFrag = null;
    telemetry.inFlightSlowRatio = null;
    syncWatchdog();
  };

  const attachHls = (hls: DynamicBufferHlsLike | null | undefined) => {
    if (disposed) return;
    if (!hls) {
      detachHls();
      return;
    }
    if (activeHls === hls) {
      recomputeAndApply();
      return;
    }

    detachHls();
    resetSessionTelemetry();
    activeHls = hls;
    speedTracker.startSession();

    unbindHlsEvents = bindDynamicBufferHlsEvents({
      hls,
      art,
      state: telemetry,
      now,
      isDisposed: () => disposed,
      isActiveHls: (target) => activeHls === target,
      resolveArtVideo,
      getForwardBufferedSeconds,
      persistSpeedHint: speedTracker.persistSpeedHint,
      flushSpeedHistory: speedTracker.flushHistory,
      recordStall,
      recomputeAndApply,
      buildPlan,
      syncWatchdog,
      onRebufferProgressCheck: () => {
        if (rebuffer.isHoldActive()) {
          rebuffer.checkRebufferHoldProgress();
        }
      },
      maybeStartRebufferHold: rebuffer.maybeStartRebufferHold,
      detachHls,
    });

    recomputeAndApply();
  };

  // 注册 Artplayer 设置项（默认智能动态）
  const initialPlan = buildPlan(now());
  lastTooltipText = initialPlan.tooltip;
  registerDynamicBufferSetting({
    art,
    initialStrategy: strategy,
    initialTooltip: initialPlan.tooltip,
    getLastTooltip: () => lastTooltipText,
    getStrategyLabel,
    onSelectStrategy: (next) => {
      strategy = next;
      saveBufferStrategyPreference(next);
      return recomputeAndApply();
    },
  });
  recomputeAndApply();

  let unbindMediaListeners: (() => void) | null = null;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    rebuffer.cancelRebufferHold(false);
    rebuffer.clearBufferingNotice();
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
    detachHls();
    unbindMediaListeners?.();
    unbindMediaListeners = null;
  };

  unbindMediaListeners = bindDynamicBufferMediaListeners({
    art,
    video: resolveArtVideo(art),
    connection: getNavigatorConnection(),
    onPlaying: () => {
      hasRenderedPlayback = true;
      rebuffer.clearBufferingNotice();
      recomputeAndApply();
    },
    onCanPlay: () => {
      hasRenderedPlayback = true;
      rebuffer.clearBufferingNotice();
      recomputeAndApply();
    },
    onPlay: () => {
      if (rebuffer.isHoldActive() && !rebuffer.isProgrammaticPlay()) {
        rebuffer.cancelRebufferHold(true);
      }
    },
    onProgress: () => {
      if (rebuffer.isHoldActive()) {
        rebuffer.checkRebufferHoldProgress();
      }
    },
    onPause: () => {
      if (!rebuffer.isProgrammaticPause() && !rebuffer.isHoldActive()) {
        rebuffer.clearBufferingNotice();
      }
      recomputeAndApply();
    },
    onRateChange: () => {
      recomputeAndApply();
    },
    onTimeUpdate: () => {
      speedTracker.observeMediaTime(resolveArtVideo(art));
    },
    onPageHide: () => {
      speedTracker.flushHistory();
    },
    onVisibilityChange: () => {
      if (typeof document !== 'undefined' && document.hidden) {
        speedTracker.flushHistory();
      }
    },
    onSeeking: () => {
      speedTracker.resetObservedMediaTime();
      rebuffer.cancelRebufferHold(false);
      rebuffer.clearBufferingNotice();
      telemetry.inFlightFrag = null;
      telemetry.inFlightSlowRatio = null;
      syncWatchdog();
    },
    onWaiting: () => {
      const targetVideo = resolveArtVideo(art);
      if (
        !targetVideo ||
        targetVideo.paused ||
        targetVideo.seeking ||
        targetVideo.ended ||
        !hasRenderedPlayback
      ) {
        return;
      }
      recordStall(30, true);
      if (rebuffer.maybeStartRebufferHold(targetVideo, buildPlan(now()))) {
        return;
      }
      rebuffer.scheduleBufferingNotice();
    },
    onConnectionChange: () => {
      recomputeAndApply();
    },
    onArtRestart: () => {
      const currentVideo = resolveArtVideo(art) as
        | (HTMLVideoElement & { hls?: DynamicBufferHlsLike | null })
        | null
        | undefined;
      if (currentVideo?.hls && currentVideo.hls !== activeHls) {
        attachHls(currentVideo.hls);
      } else {
        recomputeAndApply();
      }
    },
    onDispose: dispose,
    attachExistingHls: attachHls,
  });

  return {
    attachHls,
    setMemoryPressure(nextPressure: BufferMemoryPressure) {
      if (memoryPressure === nextPressure) return;
      memoryPressure = nextPressure;
      recomputeAndApply();
    },
    setStrategy(nextStrategy: BufferStrategy) {
      if (strategy === nextStrategy) return;
      strategy = nextStrategy;
      saveBufferStrategyPreference(nextStrategy);
      recomputeAndApply();
    },
    getSnapshot(): DynamicBufferTelemetrySnapshot {
      const currentNow = now();
      const plan = buildPlan(currentNow);
      return {
        strategy,
        speedTier: plan.speedTier,
        sampleCount: telemetry.sampleCount,
        ewmaSpeedRatio: telemetry.ewmaSpeedRatio,
        ewmaTtfbMs: telemetry.ewmaTtfbMs,
        ewmaBitrateBps: telemetry.ewmaBitrateBps,
        ewmaThroughputBps: telemetry.ewmaThroughputBps,
        recentStallsCount: recentStallTimestamps.length,
        stallBoostSeconds: telemetry.stallBoostSeconds,
        isPaused: resolveArtVideo(art)?.paused ?? false,
        isLive: telemetry.isLive,
        memoryPressure,
        quotaCapSeconds: telemetry.quotaCapSeconds,
        hasActiveProgress:
          telemetry.realSampleCount > 0 ||
          telemetry.inFlightFrag !== null ||
          (activeHls?.levels?.length ?? 0) > 0,
        rebufferHoldActive: rebuffer.isHoldActive(),
        plan,
      };
    },
    dispose,
  };
}
