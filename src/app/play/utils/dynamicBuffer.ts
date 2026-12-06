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
import { createRebufferHoldManager } from './dynamicBufferRebuffer';
import {
  bindDynamicBufferMediaListeners,
  registerDynamicBufferSetting,
  updateDynamicBufferSettingTooltip,
} from './dynamicBufferUi';
import { MEMORY_PRESSURE_BUFFER_LIMITS } from './hlsBufferLimits';
import {
  getSourceSpeedHistory,
  isSourceHistoricallySlow,
  recordSourceSpeedSession,
} from './sourceSpeedHistory';

export type BufferStrategy = 'auto' | 'aggressive' | 'balanced';

export type SourceSpeedTier = 'fast' | 'normal' | 'slow' | 'very_slow';

export type BufferMemoryPressure = 'low' | 'medium' | 'high' | 'critical';

export interface BufferDeviceInfo {
  isMobile: boolean;
  isIOS: boolean;
  isIOS13?: boolean;
  /** 设备内存估算（GB，来自 navigator.deviceMemory；未提供时视为现代桌面 ≥8GB） */
  deviceMemoryGB?: number;
}

export interface NetworkHint {
  effectiveType?: string;
  downlinkMbps?: number;
  saveData?: boolean;
}

export interface SpeedClassificationInput {
  ewmaSpeedRatio: number | null;
  inFlightSlowRatio: number | null;
  ewmaTtfbMs: number | null;
  recentStallsCount: number;
  playbackRate: number;
  sampleCount: number;
  networkHint?: NetworkHint;
}

export interface DynamicBufferInput {
  strategy: BufferStrategy;
  deviceInfo: BufferDeviceInfo;
  speedTier: SourceSpeedTier;
  playbackRate: number;
  isPaused: boolean;
  hasRenderedPlayback?: boolean;
  sampleCount?: number;
  isLive: boolean;
  stallBoostSeconds: number;
  estimatedBitrateBps: number | null;
  memoryPressure: BufferMemoryPressure;
  saveData?: boolean;
  quotaCapSeconds?: number | null;
}

export interface DynamicBufferPlan {
  speedTier: SourceSpeedTier;
  maxBufferLength: number;
  maxMaxBufferLength: number;
  maxBufferSize: number;
  backBufferLength: number;
  maxTimeToFirstByteMs: number;
  maxLoadTimeMs: number;
  tooltip: string;
}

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

const BUFFER_STRATEGY_STORAGE_KEY = 'player_buffer_strategy_v1';
const STALL_WINDOW_MS = 120_000;
const STALL_DEBOUNCE_MS = 1_500;
const STALL_DECAY_GRACE_MS = 45_000;
const STALL_DECAY_INTERVAL_MS = 15_000;
const STALL_DECAY_STEP_SECONDS = 5;
const MAX_STALL_BOOST_SECONDS = 90;
const IN_FLIGHT_WATCHDOG_INTERVAL_MS = 1_000;
const SOURCE_SPEED_HINT_TTL_MS = 10 * 60 * 1000;
const MAX_SOURCE_SPEED_HINTS = 50;

interface SourceSpeedHintEntry {
  ewmaSpeedRatio: number;
  ewmaTtfbMs: number | null;
  updatedAt: number;
}

const sourceSpeedHints = new Map<string, SourceSpeedHintEntry>();

export function clearDynamicBufferSpeedHints(): void {
  sourceSpeedHints.clear();
}

function resolveSpeedHintKey(
  sourceKey?: string,
  streamUrl?: string,
): string | null {
  let host = '';
  if (streamUrl) {
    try {
      host = new URL(streamUrl).hostname;
    } catch {
      /* ignore invalid url */
    }
  }
  const source = sourceKey?.trim() || '';
  if (!source && !host) return null;
  return `${source}::${host}`;
}

function saveSourceSpeedHint(
  key: string | null,
  entry: SourceSpeedHintEntry,
): void {
  if (!key) return;
  if (sourceSpeedHints.has(key)) {
    sourceSpeedHints.delete(key);
  } else if (sourceSpeedHints.size >= MAX_SOURCE_SPEED_HINTS) {
    const oldestKey = sourceSpeedHints.keys().next().value;
    if (oldestKey) sourceSpeedHints.delete(oldestKey);
  }
  sourceSpeedHints.set(key, entry);
}

function formatThroughput(bps: number | null): string | null {
  if (typeof bps !== 'number' || !Number.isFinite(bps) || bps <= 0) {
    return null;
  }
  const bytesPerSec = bps / 8;
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
}

type TierConfig = {
  maxBufferLength: number;
  maxBufferSize: number;
  maxMaxBufferLength: number;
  backBufferLength: number;
};

type DeviceBufferProfile = {
  tiers: Record<SourceSpeedTier, TierConfig>;
  pauseBonusSeconds: number;
  hardMaxSeconds: number;
  hardMaxBytes: number;
  aggressiveTargetSeconds: number;
  balancedTargetSeconds: number;
  balancedMaxBytes: number;
};

// 现代桌面（16GB+ 等常规 PC）：浏览器主要受单标签 MSE SourceBuffer 配额限制，
// 放宽至 120MB~500MB / 60s~480s，并由 BUFFER_FULL_ERROR 自动降档兜底。
const DESKTOP_PROFILE: DeviceBufferProfile = {
  tiers: {
    fast: {
      maxBufferLength: 60,
      maxBufferSize: 120 * 1000 * 1000,
      maxMaxBufferLength: 120,
      backBufferLength: 45,
    },
    normal: {
      maxBufferLength: 180,
      maxBufferSize: 180 * 1000 * 1000,
      maxMaxBufferLength: 240,
      backBufferLength: 60,
    },
    slow: {
      maxBufferLength: 240,
      maxBufferSize: 300 * 1000 * 1000,
      maxMaxBufferLength: 360,
      backBufferLength: 60,
    },
    very_slow: {
      maxBufferLength: 300,
      maxBufferSize: 450 * 1000 * 1000,
      maxMaxBufferLength: 480,
      backBufferLength: 90,
    },
  },
  pauseBonusSeconds: 90,
  hardMaxSeconds: 480,
  hardMaxBytes: 500 * 1000 * 1000,
  aggressiveTargetSeconds: 300,
  balancedTargetSeconds: 60,
  balancedMaxBytes: 120 * 1000 * 1000,
};

// 低内存桌面设备（navigator.deviceMemory <= 4GB）
const LOW_MEM_DESKTOP_PROFILE: DeviceBufferProfile = {
  tiers: {
    fast: {
      maxBufferLength: 45,
      maxBufferSize: 80 * 1000 * 1000,
      maxMaxBufferLength: 90,
      backBufferLength: 30,
    },
    normal: {
      maxBufferLength: 120,
      maxBufferSize: 120 * 1000 * 1000,
      maxMaxBufferLength: 180,
      backBufferLength: 30,
    },
    slow: {
      maxBufferLength: 150,
      maxBufferSize: 180 * 1000 * 1000,
      maxMaxBufferLength: 240,
      backBufferLength: 45,
    },
    very_slow: {
      maxBufferLength: 180,
      maxBufferSize: 240 * 1000 * 1000,
      maxMaxBufferLength: 300,
      backBufferLength: 45,
    },
  },
  pauseBonusSeconds: 45,
  hardMaxSeconds: 300,
  hardMaxBytes: 250 * 1000 * 1000,
  aggressiveTargetSeconds: 180,
  balancedTargetSeconds: 45,
  balancedMaxBytes: 80 * 1000 * 1000,
};

const ANDROID_PROFILE: DeviceBufferProfile = {
  tiers: {
    fast: {
      maxBufferLength: 35,
      maxBufferSize: 55 * 1000 * 1000,
      maxMaxBufferLength: 75,
      backBufferLength: 20,
    },
    normal: {
      maxBufferLength: 90,
      maxBufferSize: 70 * 1000 * 1000,
      maxMaxBufferLength: 180,
      backBufferLength: 20,
    },
    slow: {
      maxBufferLength: 105,
      maxBufferSize: 100 * 1000 * 1000,
      maxMaxBufferLength: 180,
      backBufferLength: 25,
    },
    very_slow: {
      maxBufferLength: 120,
      maxBufferSize: 130 * 1000 * 1000,
      maxMaxBufferLength: 180,
      backBufferLength: 25,
    },
  },
  pauseBonusSeconds: 30,
  hardMaxSeconds: 180,
  hardMaxBytes: 140 * 1000 * 1000,
  aggressiveTargetSeconds: 120,
  balancedTargetSeconds: 35,
  balancedMaxBytes: 55 * 1000 * 1000,
};

const IOS_PROFILE: DeviceBufferProfile = {
  tiers: {
    fast: {
      maxBufferLength: 25,
      maxBufferSize: 45 * 1000 * 1000,
      maxMaxBufferLength: 60,
      backBufferLength: 15,
    },
    normal: {
      maxBufferLength: 60,
      maxBufferSize: 60 * 1000 * 1000,
      maxMaxBufferLength: 120,
      backBufferLength: 15,
    },
    slow: {
      maxBufferLength: 75,
      maxBufferSize: 80 * 1000 * 1000,
      maxMaxBufferLength: 120,
      backBufferLength: 15,
    },
    very_slow: {
      maxBufferLength: 90,
      maxBufferSize: 100 * 1000 * 1000,
      maxMaxBufferLength: 120,
      backBufferLength: 15,
    },
  },
  pauseBonusSeconds: 25,
  hardMaxSeconds: 120,
  hardMaxBytes: 110 * 1000 * 1000,
  aggressiveTargetSeconds: 90,
  balancedTargetSeconds: 25,
  balancedMaxBytes: 45 * 1000 * 1000,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readDeviceMemoryGB(): number | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const nav = navigator as Navigator & { deviceMemory?: number };
  return typeof nav.deviceMemory === 'number' &&
    Number.isFinite(nav.deviceMemory) &&
    nav.deviceMemory > 0
    ? nav.deviceMemory
    : undefined;
}

function getDeviceProfile(deviceInfo: BufferDeviceInfo): DeviceBufferProfile {
  if (!deviceInfo.isMobile) {
    const memoryGB = deviceInfo.deviceMemoryGB ?? readDeviceMemoryGB();
    if (typeof memoryGB === 'number' && memoryGB <= 4) {
      return LOW_MEM_DESKTOP_PROFILE;
    }
    return DESKTOP_PROFILE;
  }
  if (deviceInfo.isIOS) return IOS_PROFILE;
  return ANDROID_PROFILE;
}

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  saveData?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

function getNavigatorConnection(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
  };
  return nav.connection ?? null;
}

export function readNetworkHint(): NetworkHint {
  const connection = getNavigatorConnection();
  if (!connection) return {};
  return {
    effectiveType:
      typeof connection.effectiveType === 'string'
        ? connection.effectiveType
        : undefined,
    downlinkMbps:
      typeof connection.downlink === 'number' &&
      Number.isFinite(connection.downlink)
        ? connection.downlink
        : undefined,
    saveData: connection.saveData === true,
  };
}

export function readBufferStrategyPreference(): BufferStrategy {
  if (typeof localStorage === 'undefined') return 'auto';
  try {
    const raw = localStorage.getItem(BUFFER_STRATEGY_STORAGE_KEY);
    if (raw === 'auto' || raw === 'aggressive' || raw === 'balanced') {
      return raw;
    }
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function saveBufferStrategyPreference(strategy: BufferStrategy): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(BUFFER_STRATEGY_STORAGE_KEY, strategy);
  } catch {
    /* 存储不可用时忽略，不影响播放缓冲 */
  }
}

export function getForwardBufferedSeconds(
  video: Pick<HTMLMediaElement, 'buffered' | 'currentTime'> | null | undefined,
): number {
  if (!video || !video.buffered) return 0;
  const { buffered, currentTime } = video;
  const pos = Number.isFinite(currentTime) ? currentTime : 0;

  try {
    for (let i = 0; i < buffered.length; i += 1) {
      const start = buffered.start(i);
      const end = buffered.end(i);
      if (pos >= start - 0.1 && pos <= end) {
        return Math.max(0, end - pos);
      }
    }
  } catch {
    return 0;
  }

  return 0;
}

export function classifySourceSpeedTier(
  input: SpeedClassificationInput,
): SourceSpeedTier {
  const rate = Math.max(
    1,
    Number.isFinite(input.playbackRate) ? input.playbackRate : 1,
  );
  const candidates = [input.ewmaSpeedRatio, input.inFlightSlowRatio].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0,
  );
  const rawRatio = candidates.length > 0 ? Math.min(...candidates) : null;
  const effectiveMargin = rawRatio !== null ? rawRatio / rate : null;
  const ttfb =
    typeof input.ewmaTtfbMs === 'number' && Number.isFinite(input.ewmaTtfbMs)
      ? input.ewmaTtfbMs
      : null;

  if (
    input.recentStallsCount >= 2 ||
    (effectiveMargin !== null && effectiveMargin < 1.4) ||
    (ttfb !== null && ttfb >= 2500)
  ) {
    return 'very_slow';
  }

  if (
    input.recentStallsCount >= 1 ||
    (effectiveMargin !== null && effectiveMargin < 2.5) ||
    (ttfb !== null && ttfb >= 1200)
  ) {
    return 'slow';
  }

  if (effectiveMargin === null) {
    const hint = input.networkHint;
    if (
      hint?.effectiveType === '2g' ||
      hint?.effectiveType === 'slow-2g' ||
      (typeof hint?.downlinkMbps === 'number' &&
        hint.downlinkMbps > 0 &&
        hint.downlinkMbps < 1.5)
    ) {
      return 'very_slow';
    }
    if (
      hint?.effectiveType === '3g' ||
      (typeof hint?.downlinkMbps === 'number' &&
        hint.downlinkMbps > 0 &&
        hint.downlinkMbps < 3.5)
    ) {
      return 'slow';
    }
    return 'normal';
  }

  if (
    effectiveMargin >= 5.0 &&
    (ttfb === null || ttfb < 600) &&
    input.sampleCount >= 2
  ) {
    return 'fast';
  }

  return 'normal';
}

export interface RebufferTargetInput {
  speedTier: SourceSpeedTier;
  strategy: BufferStrategy;
  playbackRate: number;
  memoryPressure: BufferMemoryPressure;
  isLive: boolean;
  maxBufferLength: number;
  remainingDurationSeconds?: number | null;
}

/**
 * 卡顿滞回目标水位（秒）：
 * 仅对慢源/极慢源（或强力模式）在低内存压力点播场景启用，避免卡住后刚下完 1~2 秒就续播造成连环卡顿。
 * 返回 0 表示不启用主动攒缓冲。
 */
export function computeRebufferTargetSeconds(
  input: RebufferTargetInput,
): number {
  if (
    input.memoryPressure !== 'low' ||
    input.isLive ||
    input.strategy === 'balanced'
  ) {
    return 0;
  }
  if (
    input.strategy !== 'aggressive' &&
    input.speedTier !== 'slow' &&
    input.speedTier !== 'very_slow'
  ) {
    return 0;
  }
  const rate = clamp(
    Number.isFinite(input.playbackRate) ? input.playbackRate : 1,
    1,
    2,
  );
  const base =
    input.strategy === 'aggressive' || input.speedTier === 'very_slow' ? 12 : 8;
  let target = Math.min(18, Math.round(base * rate), input.maxBufferLength);
  if (
    typeof input.remainingDurationSeconds === 'number' &&
    Number.isFinite(input.remainingDurationSeconds) &&
    input.remainingDurationSeconds > 0
  ) {
    if (input.remainingDurationSeconds <= 6) {
      return 0;
    }
    target = Math.min(target, Math.floor(input.remainingDurationSeconds - 2));
  }
  return target >= 4 ? target : 0;
}

function formatTooltip(
  strategy: BufferStrategy,
  speedTier: SourceSpeedTier,
  maxBufferLength: number,
  options: {
    memoryPressure: BufferMemoryPressure;
    pauseBonusApplied: boolean;
    isLive: boolean;
    stallBoostSeconds: number;
  },
): string {
  const target = `目标 ${maxBufferLength}s`;
  if (options.memoryPressure !== 'low') {
    return `内存保护 · ${target}`;
  }
  if (strategy === 'aggressive') {
    return options.pauseBonusApplied
      ? `强力 · 暂停预缓 ${target}`
      : `强力 · ${target}`;
  }
  if (strategy === 'balanced') {
    return `省流 · ${target}`;
  }
  if (options.isLive) {
    return `智能 · 直播 ${target}`;
  }
  if (options.pauseBonusApplied) {
    return `智能 · 暂停预缓 ${target}`;
  }
  if (options.stallBoostSeconds > 0 && speedTier !== 'fast') {
    return `智能 · 抗卡顿 ${target}`;
  }

  switch (speedTier) {
    case 'fast':
      return `智能 · 流畅 ${target}`;
    case 'slow':
      return `智能 · 慢源增缓 ${target}`;
    case 'very_slow':
      return `智能 · 极慢强缓 ${target}`;
    default:
      return `智能 · 标准 ${target}`;
  }
}

export function computeDynamicBufferTarget(
  input: DynamicBufferInput,
): DynamicBufferPlan {
  const profile = getDeviceProfile(input.deviceInfo);
  const { isMobile } = input.deviceInfo;

  if (input.memoryPressure !== 'low') {
    const cap = MEMORY_PRESSURE_BUFFER_LIMITS[input.memoryPressure];
    const quota =
      typeof input.quotaCapSeconds === 'number' && input.quotaCapSeconds > 0
        ? input.quotaCapSeconds
        : Infinity;
    const maxBufferLength = Math.min(cap.maxBufferLength, quota);

    return {
      ...cap,
      speedTier: input.speedTier,
      maxBufferLength,
      maxMaxBufferLength: Math.min(cap.maxMaxBufferLength, quota),
      maxTimeToFirstByteMs: input.memoryPressure === 'critical' ? 3000 : 8000,
      maxLoadTimeMs: 30000,
      tooltip: formatTooltip(input.strategy, input.speedTier, maxBufferLength, {
        memoryPressure: input.memoryPressure,
        pauseBonusApplied: false,
        isLive: input.isLive,
        stallBoostSeconds: input.stallBoostSeconds,
      }),
    };
  }

  const rate = clamp(
    Number.isFinite(input.playbackRate) ? input.playbackRate : 1,
    1,
    2,
  );
  const effectiveTier: SourceSpeedTier =
    input.strategy === 'aggressive'
      ? 'very_slow'
      : input.strategy === 'balanced'
        ? input.stallBoostSeconds > 0
          ? 'normal'
          : 'fast'
        : input.saveData && input.stallBoostSeconds <= 0
          ? 'fast'
          : input.speedTier;

  const baseTierConfig = profile.tiers[effectiveTier];
  let maxBufferLength = baseTierConfig.maxBufferLength;
  let maxMaxBufferLength = baseTierConfig.maxMaxBufferLength;
  let maxBufferSize = baseTierConfig.maxBufferSize;
  let backBufferLength = baseTierConfig.backBufferLength;

  let pauseBonusApplied = false;

  if (input.strategy === 'balanced') {
    maxBufferLength = Math.round(
      profile.balancedTargetSeconds * (rate > 1.25 ? 1.2 : 1),
    );
    maxMaxBufferLength = Math.max(maxBufferLength, isMobile ? 60 : 75);
    maxBufferSize = profile.balancedMaxBytes;
  } else {
    if (input.strategy === 'aggressive') {
      maxBufferLength = profile.aggressiveTargetSeconds;
      maxMaxBufferLength = profile.hardMaxSeconds;
      maxBufferSize = profile.hardMaxBytes;
    }

    // 高倍速播放消耗缓冲更快，按倍速等比扩展媒体秒数窗口
    if (rate > 1.05) {
      maxBufferLength = Math.round(maxBufferLength * rate);
    }

    if (input.stallBoostSeconds > 0 && effectiveTier !== 'fast') {
      maxBufferLength += Math.round(input.stallBoostSeconds);
    }

    // 暂停时如果已经起播且源并不快，继续提前囤一段缓冲，恢复播放后不容易再次卡顿
    const hasSpeedEvidence =
      (input.sampleCount ?? 1) > 0 || input.stallBoostSeconds > 0;
    const allowPauseBonus =
      input.isPaused &&
      (input.hasRenderedPlayback ?? true) &&
      !input.isLive &&
      !input.saveData &&
      (input.strategy === 'aggressive' ||
        (effectiveTier !== 'fast' && hasSpeedEvidence));
    if (allowPauseBonus) {
      maxBufferLength += profile.pauseBonusSeconds;
      pauseBonusApplied = true;
    }

    maxBufferLength = clamp(
      maxBufferLength,
      profile.tiers.fast.maxBufferLength,
      profile.hardMaxSeconds,
    );
    maxMaxBufferLength = clamp(
      Math.max(maxMaxBufferLength, maxBufferLength),
      maxBufferLength,
      profile.hardMaxSeconds,
    );

    if (
      typeof input.estimatedBitrateBps === 'number' &&
      Number.isFinite(input.estimatedBitrateBps) &&
      input.estimatedBitrateBps > 0
    ) {
      const neededBytes = Math.ceil(
        (input.estimatedBitrateBps * maxBufferLength) / 8,
      );
      maxBufferSize = clamp(
        Math.max(maxBufferSize, neededBytes),
        baseTierConfig.maxBufferSize,
        profile.hardMaxBytes,
      );
    }
  }

  if (input.isLive) {
    maxBufferLength = Math.min(maxBufferLength, 45);
    maxMaxBufferLength = Math.min(maxMaxBufferLength, 60);
    backBufferLength = Math.min(backBufferLength, 15);
  }

  if (
    typeof input.quotaCapSeconds === 'number' &&
    Number.isFinite(input.quotaCapSeconds) &&
    input.quotaCapSeconds > 0
  ) {
    maxBufferLength = Math.min(maxBufferLength, input.quotaCapSeconds);
    maxMaxBufferLength = Math.min(maxMaxBufferLength, input.quotaCapSeconds);
    maxBufferSize = Math.min(maxBufferSize, 150 * 1000 * 1000);
  }

  const isSlowNetwork =
    effectiveTier === 'slow' || effectiveTier === 'very_slow';
  const maxTimeToFirstByteMs = isSlowNetwork
    ? isMobile
      ? 10000
      : 15000
    : isMobile
      ? 6000
      : 10000;
  const maxLoadTimeMs = isSlowNetwork
    ? isMobile
      ? 90000
      : 120000
    : isMobile
      ? 60000
      : 90000;

  return {
    speedTier: effectiveTier,
    maxBufferLength,
    maxMaxBufferLength,
    maxBufferSize,
    backBufferLength,
    maxTimeToFirstByteMs,
    maxLoadTimeMs,
    tooltip: formatTooltip(input.strategy, effectiveTier, maxBufferLength, {
      memoryPressure: input.memoryPressure,
      pauseBonusApplied,
      isLive: input.isLive,
      stallBoostSeconds: input.stallBoostSeconds,
    }),
  };
}

function getStrategyLabel(strategy: BufferStrategy): string {
  switch (strategy) {
    case 'aggressive':
      return '强力预缓';
    case 'balanced':
      return '省流标准';
    default:
      return '智能动态';
  }
}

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

  // 持久化测速历史（按源 key）：累计本会话增量，切源/离开页面/定时写入
  let historySourceKey: string | null = null;
  let sessionStallCount = 0;
  let sessionPlayedSeconds = 0;
  let flushedSampleCount = 0;
  let flushedStallCount = 0;
  let flushedPlayedSeconds = 0;
  let lastObservedMediaTime: number | null = null;

  const flushSpeedHistory = () => {
    if (!historySourceKey || telemetry.isLive) return;
    const newSamples = telemetry.realSampleCount - flushedSampleCount;
    const newStalls = sessionStallCount - flushedStallCount;
    const newPlayedSeconds = sessionPlayedSeconds - flushedPlayedSeconds;
    if (newSamples <= 0 && newStalls <= 0 && newPlayedSeconds < 5) return;
    const currentNow = now();
    recordSourceSpeedSession(
      historySourceKey,
      {
        speedRatio: newSamples > 0 ? telemetry.ewmaSpeedRatio : null,
        ttfbMs: newSamples > 0 ? telemetry.ewmaTtfbMs : null,
        throughputBps: newSamples > 0 ? telemetry.ewmaThroughputBps : null,
        newSamples: Math.max(0, newSamples),
        newStalls: Math.max(0, newStalls),
        newPlayedSeconds: Math.max(0, newPlayedSeconds),
      },
      currentNow,
    );
    flushedSampleCount = telemetry.realSampleCount;
    flushedStallCount = sessionStallCount;
    flushedPlayedSeconds = sessionPlayedSeconds;
    telemetry.lastHistoryFlushAt = currentNow;
  };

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
    sessionStallCount = 0;
    sessionPlayedSeconds = 0;
    flushedSampleCount = 0;
    flushedStallCount = 0;
    flushedPlayedSeconds = 0;
    lastObservedMediaTime = null;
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

  const persistSpeedHint = (currentNow: number) => {
    if (telemetry.ewmaSpeedRatio === null) return;
    const hintKey = resolveSpeedHintKey(getSourceKey?.(), getStreamUrl?.());
    saveSourceSpeedHint(hintKey, {
      ewmaSpeedRatio: telemetry.ewmaSpeedRatio,
      ewmaTtfbMs: telemetry.ewmaTtfbMs,
      updatedAt: currentNow,
    });
  };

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
        sessionStallCount += 1;
      }
      if (telemetry.ewmaSpeedRatio === null) {
        telemetry.ewmaSpeedRatio = 1.2;
      }
      persistSpeedHint(currentNow);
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
        const nextInFlightRatio = clamp(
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
    flushSpeedHistory();
    rebuffer.cancelRebufferHold(false);
    rebuffer.clearBufferingNotice();
    unbindHlsEvents?.();
    unbindHlsEvents = null;
    activeHls = null;
    telemetry.inFlightFrag = null;
    telemetry.inFlightSlowRatio = null;
    syncWatchdog();
  };

  const warmStartFromSpeedHistory = () => {
    const hintKey = resolveSpeedHintKey(getSourceKey?.(), getStreamUrl?.());
    const hint = hintKey ? sourceSpeedHints.get(hintKey) : undefined;
    const historyNow = now();
    if (
      !(hint && historyNow - hint.updatedAt <= SOURCE_SPEED_HINT_TTL_MS) &&
      isSourceHistoricallySlow(historySourceKey, historyNow)
    ) {
      const history = getSourceSpeedHistory(historySourceKey, historyNow);
      telemetry.ewmaSpeedRatio = Math.min(history?.speedRatio ?? 2, 2);
      telemetry.ewmaTtfbMs = history?.ttfbMs ?? null;
      telemetry.sampleCount = 1;
    } else if (hint && now() - hint.updatedAt <= SOURCE_SPEED_HINT_TTL_MS) {
      const hintTier = classifySourceSpeedTier({
        ewmaSpeedRatio: hint.ewmaSpeedRatio,
        inFlightSlowRatio: null,
        ewmaTtfbMs: hint.ewmaTtfbMs,
        recentStallsCount: 0,
        playbackRate: resolveArtVideo(art)?.playbackRate ?? 1,
        sampleCount: 1,
      });
      if (hintTier === 'slow' || hintTier === 'very_slow') {
        telemetry.ewmaSpeedRatio = hint.ewmaSpeedRatio;
        telemetry.ewmaTtfbMs = hint.ewmaTtfbMs;
        telemetry.sampleCount = 1;
      }
    }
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
    historySourceKey = getSourceKey?.()?.trim() || null;
    warmStartFromSpeedHistory();

    unbindHlsEvents = bindDynamicBufferHlsEvents({
      hls,
      art,
      state: telemetry,
      now,
      isDisposed: () => disposed,
      isActiveHls: (target) => activeHls === target,
      resolveArtVideo,
      getForwardBufferedSeconds,
      persistSpeedHint,
      flushSpeedHistory,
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
      const targetVideo = resolveArtVideo(art);
      if (!targetVideo || targetVideo.seeking) {
        lastObservedMediaTime = null;
        return;
      }
      const current = targetVideo.currentTime;
      if (!Number.isFinite(current)) return;
      if (lastObservedMediaTime !== null && !targetVideo.paused) {
        const delta = current - lastObservedMediaTime;
        if (delta > 0 && delta <= 3) {
          sessionPlayedSeconds += delta;
        }
      }
      lastObservedMediaTime = current;
    },
    onPageHide: () => {
      flushSpeedHistory();
    },
    onVisibilityChange: () => {
      if (typeof document !== 'undefined' && document.hidden) {
        flushSpeedHistory();
      }
    },
    onSeeking: () => {
      lastObservedMediaTime = null;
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
