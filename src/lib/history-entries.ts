import {
  buildUserMenuFavoriteRecords,
  type FavoriteRecord,
  type UserMenuFavoriteRecord,
} from './favorite-items';
import { formatLiveWatchDuration, isLivePlayRecord } from './live-play-record';
import { parseStorageKey } from './storage-key';
import type { PlayRecord } from './types';
import {
  buildUserMenuContinueWatchingRecords,
  calculatePlayRecordProgress,
} from './user-menu-continue-watching';
import { IMAGE_PLACEHOLDER_URL } from './utils';
import { buildPlayUrl } from './video-card-utils';

/** 历史页/下拉面板共用的条目结构（爱奇艺式大横图行） */
export interface HistoryEntry {
  key: string;
  title: string;
  poster: string;
  /** 图片右下角角标：剧集集数 / 电影剩余时长 */
  badge: string;
  /** 右侧灰字：观看状态（如「第2集 已看9%」） */
  watchLabel: string;
  /** 播放进度百分比（0-100） */
  progress: number;
  /** 记录保存时间戳（「今天/更早」分组） */
  savedAt: number;
  href: string;
  /** 是否为直播频道记录（用于渲染「直播TV」角标与台标适配） */
  isLive?: boolean;
}

/**
 * 历史面板/历史页的播放门槛：15 秒即计入历史，仅过滤点开即走的误触。
 * 继续观看首页/banner 无门槛，若沿用 UserMenu 的 2 分钟会出现
 * 「继续观看有、历史没有」的分叉（低于 2 分钟的新纪录恰好踩中）。
 */
export const HISTORY_MIN_PLAY_TIME_SECONDS = 15;

/** 剩余观看时长 → 爱奇艺式 HH:MM:SS / MM:SS */
export function formatRemainingClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 今日零点时间戳（历史记录「今天/更早」分组） */
export function getTodayStart(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/**
 * 播放记录 → 历史条目（按保存时间倒序）。
 * 复用 UserMenu 继续观看的排序，播放门槛降为 15 秒。
 */
export function buildHistoryEntries(
  records: Record<string, PlayRecord>,
  limit?: number,
): HistoryEntry[] {
  return buildUserMenuContinueWatchingRecords(records, {
    enableProgressFilter: false,
    minProgress: 0,
    maxProgress: 100,
    minPlayTimeSeconds: HISTORY_MIN_PLAY_TIME_SECONDS,
    ...(limit ? { limit } : null),
  })
    .map((record) => {
      const { source, id } = parseStorageKey(record.key) || {
        id: '',
        source: '',
      };
      const isLive = isLivePlayRecord(record, source);
      const progress = isLive ? 0 : calculatePlayRecordProgress(record);
      const title = record.title || record.search_title || '';
      const isMulti = !isLive && record.total_episodes > 1;
      const pct = Math.round(progress);
      return {
        key: record.key,
        title,
        poster: record.cover || (isLive ? IMAGE_PLACEHOLDER_URL : ''),
        badge: isLive
          ? ''
          : isMulti
            ? record.index >= record.total_episodes
              ? `${record.total_episodes}集全`
              : `共 ${record.total_episodes} 集`
            : record.total_time > record.play_time
              ? formatRemainingClock(record.total_time - record.play_time)
              : '',
        watchLabel: isLive
          ? `已观看 ${formatLiveWatchDuration(record.play_time)}`
          : isMulti
            ? `第${record.index}集 已看${pct}%`
            : progress > 0
              ? `已看 ${pct}%`
              : '待观看',
        progress,
        savedAt: record.save_time || 0,
        href: buildPlayUrl({
          origin: isLive ? 'live' : 'vod',
          from: 'playrecord',
          source,
          id,
          title,
          year: record.year,
          doubanId: record.douban_id,
          query: record.search_title,
        }),
        isLive,
      };
    })
    .filter((entry) => entry.title && entry.poster && entry.href);
}

/** 收藏 → 「在追」条目 */
export function buildWatchingEntries(
  favoritesData: Record<string, FavoriteRecord>,
  limit?: number,
): HistoryEntry[] {
  const favorites: UserMenuFavoriteRecord[] =
    buildUserMenuFavoriteRecords(favoritesData);
  const trimmed = limit ? favorites.slice(0, limit) : favorites;
  return trimmed
    .map((favorite) => {
      const { source, id } = parseStorageKey(favorite.key) || {
        id: '',
        source: '',
      };
      const isLive = favorite.origin === 'live' || source.startsWith('live_');
      return {
        key: favorite.key,
        title: favorite.title,
        poster: favorite.cover || (isLive ? IMAGE_PLACEHOLDER_URL : ''),
        badge:
          !isLive && favorite.total_episodes > 1
            ? `共 ${favorite.total_episodes} 集`
            : '',
        watchLabel: isLive
          ? favorite.source_name || '直播频道'
          : favorite.year ||
            (favorite.total_episodes > 1
              ? `共 ${favorite.total_episodes} 集`
              : ''),
        progress: 0,
        savedAt: favorite.save_time,
        href: buildPlayUrl({
          origin: isLive ? 'live' : 'vod',
          from: 'playrecord',
          source,
          id,
          title: favorite.title,
          year: favorite.year,
          query: favorite.search_title,
        }),
        isLive,
      };
    })
    .filter((entry) => entry.title && entry.poster && entry.href);
}

/** 「今天 / 更早」分组：爱奇艺历史页时间轴 */
export function groupHistoryEntriesByRecency(entries: HistoryEntry[]): {
  label: string;
  entries: HistoryEntry[];
}[] {
  const todayStart = getTodayStart();
  const groups = [
    { label: '今天', entries: [] as HistoryEntry[] },
    { label: '更早', entries: [] as HistoryEntry[] },
  ];
  for (const entry of entries) {
    (entry.savedAt >= todayStart ? groups[0] : groups[1]).entries.push(entry);
  }
  return groups.filter((group) => group.entries.length > 0);
}
