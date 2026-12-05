/**
 * HLS 配置工具
 * 根据设备类型和性能优化 HLS.js 配置
 */

import type Hls from 'hls.js';
import type { HlsConfig } from 'hls.js';

import { MEMORY_PRESSURE_BUFFER_LIMITS } from './hlsBufferLimits';

type HlsConstructor = typeof Hls;

const HLS_ERROR_TYPES = {
  NETWORK_ERROR: 'networkError',
  MEDIA_ERROR: 'mediaError',
  OTHER_ERROR: 'otherError',
} as const;

const HLS_ERROR_DETAILS = {
  MANIFEST_LOAD_ERROR: 'manifestLoadError',
  LEVEL_LOAD_ERROR: 'levelLoadError',
  FRAG_LOAD_ERROR: 'fragLoadError',
  FRAG_PARSING_ERROR: 'fragParsingError',
  BUFFER_APPEND_ERROR: 'bufferAppendError',
  MSE_ERROR: 'mseError',
  MSE_UNSUPPORTED_CODEC: 'mseUnsupportedCodec',
} as const;

const HLS_EVENTS = {
  BUFFER_RESET: 'hlsBufferReset',
  DESTROYING: 'hlsDestroying',
  ERROR: 'hlsError',
} as const;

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

interface HlsErrorData {
  type?: string;
  details?: string;
  fatal?: boolean;
  response?: unknown;
  networkDetails?: unknown;
  err?: unknown;
  error?: unknown;
  context?: {
    url?: string;
  };
  url?: string;
}

export type HlsRuntimeInstance = InstanceType<HlsConstructor> & {
  levels: Array<{ height?: number }>;
  currentLevel: number;
};

const MANIFEST_LIKE_ERROR_DETAILS = new Set<unknown>([
  HLS_ERROR_DETAILS.MANIFEST_LOAD_ERROR,
  HLS_ERROR_DETAILS.LEVEL_LOAD_ERROR,
  HLS_ERROR_DETAILS.FRAG_LOAD_ERROR,
]);

const MAX_FATAL_NETWORK_RETRIES = 2;
const MAX_FATAL_MEDIA_RETRIES = 2;
const hlsFatalRetryCounts = new WeakMap<
  HlsRuntimeInstance,
  { network: number; media: number }
>();
const destroyedHlsInstances = new WeakSet<HlsRuntimeInstance>();

function markHlsDestroyed(hls: HlsRuntimeInstance): void {
  destroyedHlsInstances.add(hls);
}

function getFatalRetryState(hls: HlsRuntimeInstance) {
  let state = hlsFatalRetryCounts.get(hls);
  if (!state) {
    state = { network: 0, media: 0 };
    hlsFatalRetryCounts.set(hls, state);
  }
  return state;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null;
}

export function extractHlsHttpStatus(errorData: unknown): number | null {
  const errorRecord = asRecord(errorData);
  const candidates = [
    errorRecord?.response,
    errorRecord?.networkDetails,
    errorRecord?.err,
    errorData,
  ];

  for (const candidate of candidates) {
    const candidateRecord = asRecord(candidate);
    if (!candidateRecord) {
      continue;
    }

    const status = candidateRecord.status;
    const code = candidateRecord.code;
    const numericStatus =
      typeof status === 'number'
        ? status
        : typeof code === 'number'
          ? code
          : null;

    if (typeof numericStatus === 'number' && Number.isFinite(numericStatus)) {
      return numericStatus;
    }
  }

  return null;
}

export function isServerUnavailableManifestError(errorData: unknown): boolean {
  const status = extractHlsHttpStatus(errorData);
  const errorRecord = asRecord(errorData);

  return (
    typeof status === 'number' &&
    status >= 500 &&
    MANIFEST_LIKE_ERROR_DETAILS.has(errorRecord?.details)
  );
}

export function isRecoverableFragmentParsingError(errorData: unknown): boolean {
  return asRecord(errorData)?.details === HLS_ERROR_DETAILS.FRAG_PARSING_ERROR;
}

export function isRecoverableTimestampAppendError(errorData: unknown): boolean {
  const errorRecord = asRecord(errorData);
  if (
    !errorRecord ||
    errorRecord.details !== HLS_ERROR_DETAILS.BUFFER_APPEND_ERROR
  ) {
    return false;
  }

  const errRecord = asRecord(errorRecord.err);
  const message =
    typeof errRecord?.message === 'string'
      ? errRecord.message
      : typeof errorRecord.error === 'string'
        ? errorRecord.error
        : '';

  return message.toLowerCase().includes('timestamp');
}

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
 * HLS 错误处理
 */
export function handleHlsError(
  event: unknown,
  data: HlsErrorData,
  hls: HlsRuntimeInstance,
  video: HTMLVideoElement,
  onFatalError?: (errorMessage: string) => void,
): void {
  if (data.fatal) {
    console.error('HLS Error:', event, data);
  } else {
    console.warn('HLS Error:', event, data);
  }

  // 构建用户友好的错误信息
  const getErrorMessage = (errorData: HlsErrorData): string => {
    if (errorData.type === HLS_ERROR_TYPES.NETWORK_ERROR) {
      // 提取具体网络错误信息
      const url = errorData.context?.url || errorData.url || '未知地址';
      const details = errorData.details || '';
      let message = `网络错误`;

      // 尝试从错误中提取更多详细信息
      if (details === 'manifestLoadError') {
        message = `无法加载播放列表 (manifestLoadError)`;
      } else if (details === 'levelLoadError') {
        message = `无法加载播放级别 (levelLoadError)`;
      } else if (details === 'fragLoadError') {
        message = `无法加载视频片段 (fragLoadError)`;
      }

      // 尝试获取底层网络错误
      const networkError =
        errorData.response || errorData.networkDetails || errorData.err;
      const networkErrorRecord = asRecord(networkError);
      if (networkErrorRecord) {
        if (networkErrorRecord.code) {
          message += ` - 错误代码: ${networkErrorRecord.code}`;
        }
        if (networkErrorRecord.status) {
          message += ` - HTTP状态: ${networkErrorRecord.status}`;
        }
        if (networkErrorRecord.statusText) {
          message += ` - ${networkErrorRecord.statusText}`;
        }
      }

      if (extractHlsHttpStatus(errorData) === 0) {
        message += '（可能受地区/代理限制或未开放 CORS）';
      }

      message += `\n地址: ${url}`;

      return message;
    }

    if (errorData.type === HLS_ERROR_TYPES.MEDIA_ERROR) {
      return `媒体错误 - 视频编码或格式不兼容`;
    }

    if (errorData.type === HLS_ERROR_TYPES.OTHER_ERROR) {
      return `其他错误: ${errorData.details || errorData.type}`;
    }

    return `播放错误: ${errorData.details || errorData.type}`;
  };

  // 提取原始网络错误详情
  const extractNetworkErrorDetails = (
    errorData: HlsErrorData,
  ): string | null => {
    // 尝试从各种可能的属性中获取错误信息
    const details = errorData.details || '';
    const networkError =
      errorData.response || errorData.networkDetails || errorData.err;

    if (details === 'manifestLoadError' && networkError) {
      const networkErrorRecord = asRecord(networkError);
      if (typeof networkErrorRecord?.message === 'string') {
        return networkErrorRecord.message;
      }
      if (typeof networkError === 'string') {
        return networkError;
      }
    }

    return null;
  };

  // hls.js 1.6.x 增强：处理片段解析错误（针对initPTS修复）
  if (isRecoverableFragmentParsingError(data)) {
    hls.startLoad();
    return;
  }

  // hls.js 1.6.x 增强：处理时间戳相关错误（直播回搜修复）
  if (isRecoverableTimestampAppendError(data)) {
    try {
      const currentTime = video.currentTime;
      hls.trigger(
        HLS_EVENTS.BUFFER_RESET as Parameters<typeof hls.trigger>[0],
        undefined as never,
      );
      hls.startLoad(currentTime);
    } catch (e) {
      console.warn('缓冲区重置失败:', e);
      hls.startLoad();
    }
    return;
  }

  if (data.fatal) {
    const errorMessage = getErrorMessage(data);

    switch (data.type) {
      case HLS_ERROR_TYPES.NETWORK_ERROR: {
        const status = extractHlsHttpStatus(data);

        // 上游 5xx 往往会重试刷屏，直接交给上层自动切源
        if (isServerUnavailableManifestError(data)) {
          console.warn(`检测到上游 ${status}，停止当前源并触发切源`);
          try {
            markHlsDestroyed(hls);
            hls.destroy();
          } catch (e) {
            console.warn('销毁 HLS 实例失败:', e);
          }
          if (onFatalError) {
            onFatalError(
              `${errorMessage}\n\n上游服务暂不可用（HTTP ${status}），已尝试切换其他播放源`,
            );
          }
          return;
        }

        // 获取详细错误信息并传递给回调
        const networkDetails = extractNetworkErrorDetails(data);

        // 致命网络错误（含 manifestLoadError / levelLoadError / fragLoadError）统一按有界次数重试，
        // 避免一边 startLoad() 重试一边 500ms 定时器强判源失败，也避免无限重试阻塞自动换源。
        const retryState = getFatalRetryState(hls);
        if (retryState.network < MAX_FATAL_NETWORK_RETRIES) {
          retryState.network += 1;
          hls.startLoad();
        } else {
          try {
            markHlsDestroyed(hls);
            hls.destroy();
          } catch (e) {
            console.warn('销毁 HLS 实例失败:', e);
          }
          if (onFatalError) {
            onFatalError(
              errorMessage +
                (networkDetails ? `\n\n详情: ${networkDetails}` : ''),
            );
          }
        }
        break;
      }
      case HLS_ERROR_TYPES.MEDIA_ERROR: {
        const retryState = getFatalRetryState(hls);
        if (retryState.media >= MAX_FATAL_MEDIA_RETRIES) {
          try {
            markHlsDestroyed(hls);
            hls.destroy();
          } catch (e) {
            console.warn('销毁 HLS 实例失败:', e);
          }
          if (onFatalError) {
            onFatalError(
              errorMessage + '\n\n建议：尝试切换其他播放源或刷新页面',
            );
          }
          break;
        }

        retryState.media += 1;
        // 尝试恢复媒体错误
        try {
          hls.recoverMediaError();

          // 如果恢复失败，尝试降级处理
          if (
            data.details === HLS_ERROR_DETAILS.MSE_ERROR ||
            data.details === HLS_ERROR_DETAILS.MSE_UNSUPPORTED_CODEC
          ) {
            // 尝试重新加载更低码率的级别（若期间实例已销毁则跳过）
            setTimeout(() => {
              if (destroyedHlsInstances.has(hls)) return;
              if (hls.levels && hls.levels.length > 0) {
                const levelsWithHeight = hls.levels
                  .map((level, index) => ({
                    height: level.height || 0,
                    index,
                  }))
                  .filter((item) => item.height > 0);
                const lowestLevelIndex =
                  levelsWithHeight.length > 0
                    ? levelsWithHeight.reduce((min, item) =>
                        item.height < min.height ? item : min,
                      ).index
                    : 0;
                hls.currentLevel = lowestLevelIndex;
                hls.startLoad(video.currentTime || 0);
              }
            }, 1000);
          }
          return;
        } catch (error) {
          console.error('媒体错误恢复失败:', error);
          if (onFatalError) {
            onFatalError(errorMessage + '\n\n建议：尝试刷新页面或检查网络连接');
          }
        }
        break;
      }
      default:
        markHlsDestroyed(hls);
        hls.destroy();
        if (onFatalError) {
          onFatalError(errorMessage);
        }
        break;
    }
  } else {
    // 非致命错误也记录，但可以通过回调通知用户
    const errorMessage = getErrorMessage(data);
    console.warn('非致命HLS错误:', errorMessage);
  }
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

  // 清理旧的 HLS 实例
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
  const destroyingEvent =
    ResolvedHls.Events?.DESTROYING ?? HLS_EVENTS.DESTROYING;
  if (typeof hls.on === 'function') {
    hls.on(destroyingEvent as Parameters<typeof hls.on>[0], () => {
      markHlsDestroyed(hls);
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

/**
 * 初始化 HLS 实例
 */
export function initHls(
  video: HTMLVideoElement,
  url: string,
  options: HlsConfigOptions,
  onError?: (event: unknown, data: HlsErrorData) => void,
): HlsRuntimeInstance | null {
  return initAdaptiveHls(video, url, options, undefined, onError);
}
