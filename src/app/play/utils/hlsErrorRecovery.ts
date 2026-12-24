import type Hls from 'hls.js';

import { asRecord } from './playbackPrimitives';

type HlsConstructor = typeof Hls;

export const HLS_ERROR_TYPES = {
  NETWORK_ERROR: 'networkError',
  MEDIA_ERROR: 'mediaError',
  OTHER_ERROR: 'otherError',
} as const;

export const HLS_ERROR_DETAILS = {
  MANIFEST_LOAD_ERROR: 'manifestLoadError',
  LEVEL_LOAD_ERROR: 'levelLoadError',
  FRAG_LOAD_ERROR: 'fragLoadError',
  FRAG_PARSING_ERROR: 'fragParsingError',
  BUFFER_APPEND_ERROR: 'bufferAppendError',
  MSE_ERROR: 'mseError',
  MSE_UNSUPPORTED_CODEC: 'mseUnsupportedCodec',
} as const;

export const HLS_EVENTS = {
  BUFFER_RESET: 'hlsBufferReset',
  DESTROYING: 'hlsDestroying',
  ERROR: 'hlsError',
  MEDIA_DETACHING: 'hlsMediaDetaching',
} as const;

export interface HlsErrorData {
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
  frag?: {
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
const MEDIA_RECOVERY_COOLDOWN_MS = 3000;
const MAX_RECOVERABLE_PARSING_RETRIES = 3;
const MAX_RECOVERABLE_TIMESTAMP_RETRIES = 3;

const hlsFatalRetryCounts = new WeakMap<
  HlsRuntimeInstance,
  {
    network: number;
    media: number;
    parsing: number;
    timestamp: number;
    lastMediaRecoveryAt: number;
    lastRecoveryTime: number;
  }
>();
const destroyedHlsInstances = new WeakSet<HlsRuntimeInstance>();

export function markHlsDestroyed(hls: HlsRuntimeInstance): void {
  destroyedHlsInstances.add(hls);
}

function getFatalRetryState(hls: HlsRuntimeInstance) {
  let state = hlsFatalRetryCounts.get(hls);
  if (!state) {
    state = {
      network: 0,
      media: 0,
      parsing: 0,
      timestamp: 0,
      lastMediaRecoveryAt: 0,
      lastRecoveryTime: 0,
    };
    hlsFatalRetryCounts.set(hls, state);
  }
  return state;
}

function resolveRecoveryPosition(
  video: HTMLVideoElement,
  retryState: { lastRecoveryTime: number },
): number {
  const current = video.currentTime;
  if (Number.isFinite(current) && current > 0) {
    retryState.lastRecoveryTime = current;
    return current;
  }
  return retryState.lastRecoveryTime;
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

export function isAuthRejectedManifestError(errorData: unknown): boolean {
  const status = extractHlsHttpStatus(errorData);
  const errorRecord = asRecord(errorData);

  return (
    (status === 401 || status === 403) &&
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

function buildHlsErrorMessage(errorData: HlsErrorData): string {
  if (errorData.type === HLS_ERROR_TYPES.NETWORK_ERROR) {
    // 提取具体网络错误信息（fragLoadError / fragLoadTimeOut 的地址常挂在 frag.url 上）
    const url =
      errorData.context?.url ||
      errorData.frag?.url ||
      errorData.url ||
      '未知地址';
    const details = errorData.details || '';
    let message = '网络错误';

    if (details === 'manifestLoadError') {
      message = '无法加载播放列表 (manifestLoadError)';
    } else if (details === 'manifestLoadTimeOut') {
      message = '加载播放列表超时 (manifestLoadTimeOut)';
    } else if (details === 'levelLoadError') {
      message = '无法加载播放级别 (levelLoadError)';
    } else if (details === 'levelLoadTimeOut') {
      message = '加载播放级别超时 (levelLoadTimeOut)';
    } else if (details === 'fragLoadError') {
      message = '无法加载视频片段 (fragLoadError)';
    } else if (details === 'fragLoadTimeOut') {
      message = '加载视频片段超时 (fragLoadTimeOut)';
    } else if (details === 'keyLoadError' || details === 'keyLoadTimeOut') {
      message = `无法加载解密密钥 (${details})`;
    } else if (details) {
      message = `网络错误 (${details})`;
    }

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
    return '媒体错误 - 视频编码或格式不兼容';
  }

  if (errorData.type === HLS_ERROR_TYPES.OTHER_ERROR) {
    return `其他错误: ${errorData.details || errorData.type}`;
  }

  return `播放错误: ${errorData.details || errorData.type}`;
}

function extractNetworkErrorDetails(errorData: HlsErrorData): string | null {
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
}

/**
 * HLS 错误处理与有界重试恢复状态机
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

  // hls.js 1.6.x 增强：处理片段解析错误（有界重试，避免持续失败时阻塞自动换源）
  if (isRecoverableFragmentParsingError(data)) {
    const retryState = getFatalRetryState(hls);
    if (retryState.parsing < MAX_RECOVERABLE_PARSING_RETRIES) {
      retryState.parsing += 1;
      const resumePos = resolveRecoveryPosition(video, retryState);
      if (resumePos > 0) {
        hls.startLoad(resumePos);
      } else {
        hls.startLoad();
      }
      return;
    }
  }

  // hls.js 1.6.x 增强：处理时间戳相关错误（有界重试，超限后落入 fatal 分支触发容灾切源）
  if (isRecoverableTimestampAppendError(data)) {
    const retryState = getFatalRetryState(hls);
    if (retryState.timestamp < MAX_RECOVERABLE_TIMESTAMP_RETRIES) {
      retryState.timestamp += 1;
      const currentTime = resolveRecoveryPosition(video, retryState);
      try {
        hls.trigger(
          HLS_EVENTS.BUFFER_RESET as Parameters<typeof hls.trigger>[0],
          undefined as never,
        );
        if (currentTime > 0) {
          hls.startLoad(currentTime);
        } else {
          hls.startLoad();
        }
      } catch (e) {
        console.warn('缓冲区重置失败:', e);
        if (currentTime > 0) {
          hls.startLoad(currentTime);
        } else {
          hls.startLoad();
        }
      }
      return;
    }
  }

  if (data.fatal) {
    const errorMessage = buildHlsErrorMessage(data);

    switch (data.type) {
      case HLS_ERROR_TYPES.NETWORK_ERROR: {
        const status = extractHlsHttpStatus(data);

        // 上游 5xx 或 401/403 鉴权拒绝重试同地址无意义，直接交给上层回退下一条代理/换源
        if (
          isServerUnavailableManifestError(data) ||
          isAuthRejectedManifestError(data)
        ) {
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

        const networkDetails = extractNetworkErrorDetails(data);

        // 致命网络错误（含 manifestLoadError / levelLoadError / fragLoadError）统一按有界次数重试，
        // 避免一边 startLoad() 重试一边 500ms 定时器强判源失败，也避免无限重试阻塞自动换源。
        const retryState = getFatalRetryState(hls);
        const resumePos = resolveRecoveryPosition(video, retryState);
        if (retryState.network < MAX_FATAL_NETWORK_RETRIES) {
          retryState.network += 1;
          if (video.currentTime === 0 && resumePos > 0) {
            hls.startLoad(resumePos);
          } else {
            hls.startLoad();
          }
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
        const now = Date.now();
        const isMidPlaybackZeroDuringRecovery =
          retryState.media > 0 &&
          retryState.lastRecoveryTime > 0 &&
          (!Number.isFinite(video.currentTime) || video.currentTime === 0) &&
          now - retryState.lastMediaRecoveryAt < MEDIA_RECOVERY_COOLDOWN_MS;

        // 上一次 recoverMediaError() 刚 detachMedia() 将 video.currentTime 暂归 0，
        // 若在恢复完成前重入第二次 recoverMediaError()，会把 hls.js 内部续播点覆盖为 00:00。
        if (isMidPlaybackZeroDuringRecovery) {
          return;
        }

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

        resolveRecoveryPosition(video, retryState);
        retryState.media += 1;
        retryState.lastMediaRecoveryAt = now;
        try {
          hls.recoverMediaError();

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
                const resumePos = resolveRecoveryPosition(video, retryState);
                if (resumePos > 0) {
                  hls.startLoad(resumePos);
                } else {
                  hls.startLoad();
                }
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
    const errorMessage = buildHlsErrorMessage(data);
    console.warn('非致命HLS错误:', errorMessage);
  }
}
