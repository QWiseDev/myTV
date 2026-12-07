/** 媒体加载超时：超时后判定当前源失败并尝试自动切换源（与换源探测超时同口径） */
export const MEDIA_LOADING_TIMEOUT_MS = 10000;

/** 慢源起播宽限时长：当前源已解析清单或正在下载分片时，额外给予一次宽限缓冲避免误杀 */
export const MEDIA_LOADING_GRACE_TIMEOUT_MS = 10000;

/** 外部弹幕延迟加载：等待弹幕插件完成初始化后再拉取弹幕数据 */
export const EXTERNAL_DANMU_LOAD_DELAY_MS = 1000;

/** 播放进度常规心跳上报周期（统一 30s，配合暂停/切集/离页即时保存） */
export const PLAY_PROGRESS_SAVE_INTERVAL_MS = 30_000;

/** 常规心跳最小进度变化阈值（秒），防止暂停/微抖重复落库 */
export const PLAY_PROGRESS_MIN_DELTA_SECONDS = 3;

/** 片尾最后这段时间内不保存进度，避免记录停在片尾字幕处 */
export const NEAR_END_SKIP_SAVE_SECONDS = 180;

/** 只有足够长的视频才启用片尾跳过；短剧等短视频整片都不足阈值，必须照常保存 */
export const NEAR_END_MIN_DURATION_SECONDS = NEAR_END_SKIP_SAVE_SECONDS * 2;

export function isNearVideoEnd(currentTime: number, duration: number): boolean {
  return (
    duration >= NEAR_END_MIN_DURATION_SECONDS &&
    duration - currentTime < NEAR_END_SKIP_SAVE_SECONDS
  );
}
