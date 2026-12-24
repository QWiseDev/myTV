/**
 * HLS 配置工具
 * 根据设备类型和性能优化 HLS.js 配置
 */

import type Hls from 'hls.js';
import type { HlsConfig } from 'hls.js';

import { clearRemotePlaybackSource } from '@/lib/hls-playback';

import { MEMORY_PRESSURE_BUFFER_LIMITS } from './hlsBufferLimits';
import {
  handleHlsError,
  HLS_EVENTS,
  type HlsErrorData,
  type HlsRuntimeInstance,
  markHlsDestroyed,
} from './hlsErrorRecovery';

export {
  extractHlsHttpStatus,
  handleHlsError,
  type HlsErrorData,
  type HlsRuntimeInstance,
  isAuthRejectedManifestError,
  isRecoverableFragmentParsingError,
  isRecoverableTimestampAppendError,
  isServerUnavailableManifestError,
} from './hlsErrorRecovery';

type HlsConstructor = typeof Hls;

interface DeviceInfo {
  isMobile: boolean;
  isIOS: boolean;
  isIOS13: boolean;
}

interface HlsConfigOptions {
  deviceInfo: DeviceInfo;
  blockAdEnabled: boolean;
  customLoader?: HlsConfig['loader'];
  /** 由调用方（CDN 或本地动态导入）注入 Hls 构造器，避免 hlsConfig 静态捆绑 600KB hls.js */
  HlsCtor?: HlsConstructor;
}

type PlayerHlsConfig = Partial<HlsConfig> & Record<string, unknown>;

/**
 * 🚀 内存优化：根据内存压力获取自适应HLS配置
 */
export function getAdaptiveHlsConfig(
  options: HlsConfigOptions,
  memoryPressure?: 'low' | 'medium' | 'high' | 'critical',
): PlayerHlsConfig {
  const baseConfig = getOptimizedHlsConfig(options);

  if (!memoryPressure || memoryPressure === 'low') {
    return baseConfig;
  }

  // 根据内存压力调整配置
  return {
    ...baseConfig,
    ...MEMORY_PRESSURE_BUFFER_LIMITS[memoryPressure],

    // 进一步减少网络超时和重试
    maxLoadingDelay:
      memoryPressure === 'critical' ? 1 : baseConfig.maxLoadingDelay,
    fragLoadPolicy: {
      default: {
        maxTimeToFirstByteMs:
          memoryPressure === 'critical'
            ? 3000
            : (baseConfig.fragLoadPolicy?.default?.maxTimeToFirstByteMs ??
              8000),
        maxLoadTimeMs:
          memoryPressure === 'critical'
            ? 30000
            : (baseConfig.fragLoadPolicy?.default?.maxLoadTimeMs ?? 30000),
        timeoutRetry: {
          maxNumRetry: Math.max(
            1,
            (baseConfig.fragLoadPolicy?.default?.timeoutRetry?.maxNumRetry ||
              2) - 1,
          ),
          retryDelayMs: 0,
          maxRetryDelayMs: 0,
        },
        errorRetry: {
          maxNumRetry: Math.max(
            1,
            (baseConfig.fragLoadPolicy?.default?.errorRetry?.maxNumRetry || 3) -
              1,
          ),
          retryDelayMs: memoryPressure === 'critical' ? 500 : 1000,
          maxRetryDelayMs: memoryPressure === 'critical' ? 2000 : 4000,
        },
      },
    },

    // 关闭额外的特性以节省CPU
    enableWebVTT: false,
    preferManagedMediaSource: memoryPressure !== 'critical',
    nudgeOffset: 0.1, // 减少偏移计算
    nudgeMaxRetry: 1, // 减少重试次数
  };
}

/**
 * 获取优化的 HLS 配置
 * 参考 HLS.js 官方源码的最佳实践
 */
export function getOptimizedHlsConfig(
  options: HlsConfigOptions,
): PlayerHlsConfig {
  const { deviceInfo, customLoader } = options;
  const { isMobile, isIOS, isIOS13 } = deviceInfo;

  return {
    debug: false,
    // ✅ 优化：智能使用 Worker，避免额外线程开销
    enableWorker: !isMobile, // 移动设备关闭 Worker 避免电池消耗
    // 参考 HLS.js config.ts：移动设备关闭低延迟模式以节省资源
    lowLatencyMode: false, // ✅ 强制关闭低延迟模式，降低 CPU 占用

    // 增强的视频兼容性配置
    preferManagedMediaSource: true, // 优先使用Managed Media Source以提升兼容性
    capLevelToPlayerSize: true, // 限制码率到播放器大小，减少过载
    capLevelOnFPSDrop: true, // 当帧率下降时自动降低码率
    autoStartLoad: true,
    startLevel: -1, // 自动选择起始码率级别

    // 起播时的前向缓冲基础目标（秒），播放中由动态缓冲策略接管。
    maxBufferLength: isMobile
      ? isIOS13
        ? 30 // 旧版 iOS 起播时保留较小窗口
        : isIOS
          ? 45
          : 60
      : 90,
    backBufferLength: isMobile ? (isIOS13 ? 10 : isIOS ? 15 : 20) : 30,

    // hls.js 会按码率将字节预算折算为秒，与基础目标取较大值，再受 maxMaxBufferLength 限制。
    maxBufferSize: isMobile
      ? isIOS13
        ? 40 * 1000 * 1000
        : isIOS
          ? 60 * 1000 * 1000
          : 70 * 1000 * 1000
      : 150 * 1000 * 1000,

    /* 网络加载优化 - 参考 defaultLoadPolicy */
    maxLoadingDelay: isMobile ? (isIOS13 ? 2 : 3) : 4, // iOS13+设备更快超时
    maxBufferHole: isMobile ? (isIOS13 ? 0.05 : 0.1) : 0.1, // 减少缓冲洞容忍度

    /* Fragment管理 - 参考官方配置 */
    liveDurationInfinity: false, // 避免无限缓冲 (官方默认false)

    /* 高级优化配置 - 参考 StreamControllerConfig */
    maxMaxBufferLength: isMobile ? (isIOS13 ? 90 : 180) : 180, // 慢网大分片时目标可拉伸的硬顶
    maxFragLookUpTolerance: isMobile ? 0.1 : 0.25, // 片段查找容忍度

    /* ABR优化 - 参考 ABRControllerConfig */
    abrEwmaFastLive: isMobile ? 2 : 3, // 移动端更快的码率切换
    abrEwmaSlowLive: isMobile ? 6 : 9,
    abrBandWidthFactor: isMobile ? 0.8 : 0.95, // 移动端更保守的带宽估计

    /* 启动优化 */
    // 官方一次性首片预取：仅在 media attach 前的启动窗口提前拉取首片，
    // 无持续负载（hls.js 源码 stream-controller doTick 仅在此窗口检查该开关）；
    // 带宽估计口径官方已专门处理，不会污染 ABR。持续发热由下方缓冲上限参数控制。
    startFragPrefetch: true,
    testBandwidth: !isIOS13, // iOS13+关闭带宽测试以快速启动

    /* Loader配置 - 参考官方 fragLoadPolicy */
    fragLoadPolicy: {
      default: {
        maxTimeToFirstByteMs: isMobile ? 6000 : 10000,
        maxLoadTimeMs: isMobile ? 60000 : 90000,
        timeoutRetry: {
          maxNumRetry: isMobile ? 2 : 3,
          retryDelayMs: 0,
          maxRetryDelayMs: 0,
        },
        errorRetry: {
          maxNumRetry: isMobile ? 3 : 4,
          retryDelayMs: 1000,
          maxRetryDelayMs: isMobile ? 4000 : 8000,
        },
      },
    },

    /* 自定义loader（未传时交由 hls.js 内置 DefaultConfig.loader 处理，避免静态捆绑 hls.js） */
    ...(customLoader ? { loader: customLoader } : {}),
  };
}

/**
 * 🚀 内存优化：初始化自适应HLS实例
 */
export function initAdaptiveHls(
  video: HTMLVideoElement,
  url: string,
  options: HlsConfigOptions,
  memoryPressure?: 'low' | 'medium' | 'high' | 'critical',
  onError?: (event: unknown, data: HlsErrorData) => void,
): HlsRuntimeInstance | null {
  const ResolvedHls =
    options.HlsCtor ??
    (typeof window !== 'undefined'
      ? (window as Window & { Hls?: HlsConstructor }).Hls
      : undefined);

  if (!ResolvedHls) {
    console.error('HLS.js 未加载');
    return null;
  }

  // 清理旧的 HLS 实例前先移除投屏备用 <source>，防止 detachMedia 触发原生 HLS 劫持
  clearRemotePlaybackSource(video);
  if (video.hls) {
    markHlsDestroyed(video.hls as HlsRuntimeInstance);
    video.hls.destroy();
  }

  // 🚀 使用自适应配置
  const hlsConfig = memoryPressure
    ? getAdaptiveHlsConfig(options, memoryPressure)
    : getOptimizedHlsConfig(options);

  // 内存压力日志

  // 创建新的 HLS 实例
  const hls = new ResolvedHls(
    hlsConfig as Partial<HlsConfig>,
  ) as HlsRuntimeInstance;
  const detachingEvent =
    ResolvedHls.Events?.MEDIA_DETACHING ?? HLS_EVENTS.MEDIA_DETACHING;
  const destroyingEvent =
    ResolvedHls.Events?.DESTROYING ?? HLS_EVENTS.DESTROYING;
  if (typeof hls.on === 'function') {
    hls.on(detachingEvent as Parameters<typeof hls.on>[0], () => {
      clearRemotePlaybackSource(video);
    });
    hls.on(destroyingEvent as Parameters<typeof hls.on>[0], () => {
      markHlsDestroyed(hls);
      clearRemotePlaybackSource(video);
    });
  }

  hls.loadSource(url);
  hls.attachMedia(video);
  video.hls = hls;

  // 错误处理
  const errorEvent = ResolvedHls.Events?.ERROR ?? HLS_EVENTS.ERROR;
  hls.on(errorEvent as Parameters<typeof hls.on>[0], (event, data) => {
    if (onError) {
      onError(event, data);
    } else {
      handleHlsError(event, data, hls, video);
    }
  });

  return hls;
}
