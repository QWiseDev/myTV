import {
  isLivePlayRecord,
  LIVE_PLAY_RECORD_MIN_SECONDS,
} from './live-play-record';
import { parseStorageKey } from './storage-key';
import type { PlayRecord } from './types';

export const USER_MENU_CONTINUE_WATCHING_LIMIT = 12;
export const USER_MENU_MIN_PLAY_TIME_SECONDS = 120;

export type UserMenuContinueWatchingRecord = PlayRecord & { key: string };

export interface UserMenuContinueWatchingOptions {
  enableProgressFilter: boolean;
  minProgress: number;
  maxProgress: number;
  /** 播放时长门槛(秒)，缺省 120；历史面板覆盖为 15 秒以过滤点开即走 */
  minPlayTimeSeconds?: number;
  limit?: number;
}

export function calculatePlayRecordProgress(record: PlayRecord): number {
  if (record.total_time === 0) return 0;

  return (record.play_time / record.total_time) * 100;
}

function shouldShowContinueWatchingRecord(
  key: string,
  record: PlayRecord,
  options: UserMenuContinueWatchingOptions,
): boolean {
  const parsed = parseStorageKey(key);
  if (isLivePlayRecord(record, parsed?.source)) {
    return (record.play_time || 0) >= LIVE_PLAY_RECORD_MIN_SECONDS;
  }

  const minPlayTimeSeconds =
    options.minPlayTimeSeconds ?? USER_MENU_MIN_PLAY_TIME_SECONDS;
  if (record.play_time < minPlayTimeSeconds) {
    return false;
  }

  if (!options.enableProgressFilter) {
    return true;
  }

  const progress = calculatePlayRecordProgress(record);

  return progress >= options.minProgress && progress <= options.maxProgress;
}

export function buildUserMenuContinueWatchingRecords(
  records: Record<string, PlayRecord>,
  options: UserMenuContinueWatchingOptions,
): UserMenuContinueWatchingRecord[] {
  return Object.entries(records)
    .filter(([key, record]) =>
      shouldShowContinueWatchingRecord(key, record, options),
    )
    .sort(
      ([, left], [, right]) => (right.save_time || 0) - (left.save_time || 0),
    )
    .slice(0, options.limit ?? USER_MENU_CONTINUE_WATCHING_LIMIT)
    .map(([key, record]) => ({ ...record, key }));
}
