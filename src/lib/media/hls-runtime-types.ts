/**
 * 直播/点播共享的 HLS 错误恢复判断接口（切断 lib/live-hls -> app/play/utils/hlsConfig 反向依赖）。
 */
export interface LiveHlsRecoveryRuntime {
  isRecoverableFragmentParsingError: (data: {
    type?: unknown;
    details?: unknown;
    fatal?: boolean;
    error?: { message?: string };
    reason?: string;
  }) => boolean;
  isRecoverableTimestampAppendError: (data: {
    type?: unknown;
    details?: unknown;
    fatal?: boolean;
    error?: { message?: string };
    reason?: string;
  }) => boolean;
}
