/**
 * 动态自适应缓冲纯策略计算层：
 * 承载设备缓冲画像、速度分级、卡顿滞回目标与缓冲计划计算，与 HLS/DOM 运行时解耦。
 */

import {
  PLAY_STORAGE_KEYS,
  readStorageString,
  writeStorageString,
} from '@/lib/media/play-storage';

import { MEMORY_PRESSURE_BUFFER_LIMITS } from './hlsBufferLimits';
import {
  getForwardBufferedSeconds,
  getNavigatorConnection,
  type NetworkHint,
  readNetworkHint,
} from './playbackPrimitives';

export { getForwardBufferedSeconds, getNavigatorConnection, readNetworkHint };
export type { NetworkHint };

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

export interface RebufferTargetInput {
  speedTier: SourceSpeedTier;
  strategy: BufferStrategy;
  playbackRate: number;
  memoryPressure: BufferMemoryPressure;
  isLive: boolean;
  maxBufferLength: number;
  remainingDurationSeconds?: number | null;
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

export function clampBufferValue(
  value: number,
  min: number,
  max: number,
): number {
  return Math.min(max, Math.max(min, value));
}

export function formatThroughput(bps: number | null): string | null {
  if (typeof bps !== 'number' || !Number.isFinite(bps) || bps <= 0) {
    return null;
  }
  const bytesPerSec = bps / 8;
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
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

export function readBufferStrategyPreference(): BufferStrategy {
  const raw = readStorageString(PLAY_STORAGE_KEYS.bufferStrategy);
  if (raw === 'auto' || raw === 'aggressive' || raw === 'balanced') {
    return raw;
  }
  return 'auto';
}

export function saveBufferStrategyPreference(strategy: BufferStrategy): void {
  writeStorageString(PLAY_STORAGE_KEYS.bufferStrategy, strategy);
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
  const rate = clampBufferValue(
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

  const rate = clampBufferValue(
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

    if (rate > 1.05) {
      maxBufferLength = Math.round(maxBufferLength * rate);
    }

    if (input.stallBoostSeconds > 0 && effectiveTier !== 'fast') {
      maxBufferLength += Math.round(input.stallBoostSeconds);
    }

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

    maxBufferLength = clampBufferValue(
      maxBufferLength,
      profile.tiers.fast.maxBufferLength,
      profile.hardMaxSeconds,
    );
    maxMaxBufferLength = clampBufferValue(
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
      maxBufferSize = clampBufferValue(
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

export function getStrategyLabel(strategy: BufferStrategy): string {
  switch (strategy) {
    case 'aggressive':
      return '强力预缓';
    case 'balanced':
      return '省流标准';
    default:
      return '智能动态';
  }
}
