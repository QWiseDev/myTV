import type { PlayRecord } from './types';

/** 直播频道需连续观看满 3 分钟（180 秒）才写入播放记录，并进入观看历史 / 继续观看 */
export const LIVE_PLAY_RECORD_MIN_SECONDS = 180;

/** 直播角标文案 */
export const LIVE_BADGE_LABEL = '直播TV';

/** 判断一条播放记录是否来自直播频道 */
export function isLivePlayRecord(
  record: Pick<PlayRecord, 'origin'> | null | undefined,
  source?: string,
): boolean {
  if (record?.origin === 'live') {
    return true;
  }
  return Boolean(source && source.startsWith('live_'));
}

/** 格式化直播累计观看时长（如「3 分钟」「1 小时 15 分」） */
export function formatLiveWatchDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const totalMinutes = Math.floor(safeSeconds / 60);
  if (totalMinutes < 1) {
    return '不足 1 分钟';
  }
  if (totalMinutes < 60) {
    return `${totalMinutes} 分钟`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
}
