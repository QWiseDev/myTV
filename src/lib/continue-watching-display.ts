import {
  type HomePlayRecord,
  isHomeRecordUnfinished,
  sortHomeContinueWatchingRecords,
} from './home-display';
import {
  formatLiveWatchDuration,
  isLivePlayRecord,
  LIVE_PLAY_RECORD_MIN_SECONDS,
} from './live-play-record';
import { generateStorageKey, parseStorageKey } from './storage-key';
import type { PlayRecord } from './types';
import { buildPlayUrl } from './video-card-utils';
import type { WatchingUpdatesCache } from './watching-updates';

type WatchingUpdateSeries = WatchingUpdatesCache['updatedSeries'][number];

export interface ContinueWatchingDisplayItem {
  record: HomePlayRecord;
  source: string;
  id: string;
  progress: number;
  newEpisodesCount: number;
  latestTotalEpisodes: number;
  showContinueWatchingBadge: boolean;
  isUnfinished: boolean;
  isFinished: boolean;
  remainingSeconds: number;
  remainingTimeLabel: string | null;
  progressText: string;
  episodeBadgeText: string | null;
  playHref: string;
  isLive: boolean;
}

export interface ContinueWatchingDisplayState {
  records: HomePlayRecord[];
  displayItems: ContinueWatchingDisplayItem[];
  newEpisodeSeries: WatchingUpdateSeries[];
  continueWatchingSeries: WatchingUpdateSeries[];
  /** 基于当前已加载且未删除列表实时派生的计数，删除卡片后零延迟同步 */
  newEpisodeItemCount: number;
  unfinishedItemCount: number;
}

export interface HeroContinueDisplayItem {
  key: string;
  title: string;
  poster: string;
  year?: string;
  /** 豆瓣条目 ID：Banner 视频层按它取预告片，无值则该帧维持静态图 */
  doubanId?: number;
  episodeLabel?: string;
  href: string;
}

function getProgress(record: PlayRecord): number {
  if (record.total_time <= 0) return 0;

  return Math.min(
    100,
    Math.max(0, Math.round((record.play_time / record.total_time) * 100)),
  );
}

export function formatRemainingWatchTime(remainingSeconds: number): string {
  if (remainingSeconds <= 0) return '';
  const totalMinutes = Math.ceil(remainingSeconds / 60);
  if (totalMinutes <= 1) {
    return '剩余不足 1 分钟';
  }
  if (totalMinutes < 60) {
    return `剩余 ${totalMinutes} 分钟`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0
    ? `剩余 ${hours} 小时 ${minutes} 分`
    : `剩余 ${hours} 小时`;
}

function buildProgressText({
  record,
  progress,
  latestTotalEpisodes,
  newEpisodesCount,
  isUnfinished,
  remainingTimeLabel,
}: {
  record: PlayRecord;
  progress: number;
  latestTotalEpisodes: number;
  newEpisodesCount: number;
  isUnfinished: boolean;
  remainingTimeLabel: string | null;
}): string {
  if (latestTotalEpisodes > 1) {
    const epPrefix = `第 ${record.index} 集`;
    if (remainingTimeLabel) {
      return `${epPrefix} · ${remainingTimeLabel}`;
    }
    if (newEpisodesCount > 0) {
      return `${epPrefix} · 更新至 ${latestTotalEpisodes} 集`;
    }
    if (isUnfinished && record.index < latestTotalEpisodes) {
      return `看到${epPrefix} · 共 ${latestTotalEpisodes} 集`;
    }
    return isUnfinished
      ? `${epPrefix} · 已看 ${progress}%`
      : `已看完 · 共 ${latestTotalEpisodes} 集`;
  }

  if (!isUnfinished) {
    return progress > 0 ? '已看完' : '待观看';
  }

  if (remainingTimeLabel) {
    return `已看 ${progress}% · ${remainingTimeLabel}`;
  }

  return progress > 0 ? `已看 ${progress}%` : '继续播放';
}

function prepareContinueWatching(
  playRecords: Record<string, PlayRecord> | null,
  watchingUpdates?: WatchingUpdatesCache | null,
) {
  const records = Object.entries(playRecords ?? {})
    .filter(([key, record]) => {
      const parsed = parseStorageKey(key);
      if (isLivePlayRecord(record, parsed?.source)) {
        return (record.play_time || 0) >= LIVE_PLAY_RECORD_MIN_SECONDS;
      }
      return true;
    })
    .map(([key, record]) => ({
      ...record,
      key,
    }));
  const newEpisodeSeries: WatchingUpdateSeries[] = [];
  const continueWatchingSeries: WatchingUpdateSeries[] = [];
  const continueWatchingKeys = new Set<string>();
  const watchingUpdatesMap = new Map<string, WatchingUpdateSeries>();
  const latestTotalEpisodesByKey = new Map<string, number>();
  const priorityByKey = new Map<string, number>();

  for (const series of watchingUpdates?.updatedSeries ?? []) {
    const key = generateStorageKey(series.sourceKey, series.videoId);
    watchingUpdatesMap.set(key, series);
    if (series.hasNewEpisode) {
      priorityByKey.set(key, 0);
      if (series.videoId) newEpisodeSeries.push(series);
    } else if (series.hasContinueWatching) {
      priorityByKey.set(key, 1);
      if (series.videoId) {
        continueWatchingSeries.push(series);
        continueWatchingKeys.add(key);
      }
    }
    if (series.totalEpisodes > 0) {
      latestTotalEpisodesByKey.set(key, series.totalEpisodes);
    }
  }

  const orderedRecords = sortHomeContinueWatchingRecords(
    records,
    latestTotalEpisodesByKey,
    priorityByKey,
  );

  function buildItem(record: HomePlayRecord): ContinueWatchingDisplayItem {
    const { source, id } = parseStorageKey(record.key) || {
      id: '',
      source: '',
    };
    const isLive = isLivePlayRecord(record, source);
    const key = generateStorageKey(source, id);
    const matchedSeries = isLive ? undefined : watchingUpdatesMap.get(key);
    const latestTotalEpisodes =
      matchedSeries?.totalEpisodes || record.total_episodes;
    const newEpisodesCount = matchedSeries?.hasNewEpisode
      ? matchedSeries.newEpisodes || 0
      : 0;
    const progress = isLive ? 0 : getProgress(record);
    const isUnfinished = isHomeRecordUnfinished(record, latestTotalEpisodes);
    const remainingSeconds =
      !isLive && record.total_time > 0 && record.play_time < record.total_time
        ? Math.max(0, record.total_time - record.play_time)
        : 0;
    const remainingTimeLabel =
      isUnfinished && progress > 0 && progress < 95 && remainingSeconds > 0
        ? formatRemainingWatchTime(remainingSeconds)
        : null;
    const title = record.title || record.search_title || '';
    const playHref =
      source && id
        ? buildPlayUrl({
            origin: isLive ? 'live' : 'vod',
            from: 'playrecord',
            source,
            id,
            title,
            year: record.year,
            doubanId: record.douban_id,
            query: record.search_title,
          })
        : '';

    return {
      id,
      latestTotalEpisodes,
      newEpisodesCount,
      progress,
      record,
      showContinueWatchingBadge:
        newEpisodesCount === 0 &&
        (continueWatchingKeys.has(key) || isUnfinished),
      source,
      isUnfinished,
      isFinished: !isUnfinished && newEpisodesCount === 0,
      remainingSeconds,
      remainingTimeLabel,
      progressText: isLive
        ? `已观看 ${formatLiveWatchDuration(record.play_time)}`
        : buildProgressText({
            record,
            progress,
            latestTotalEpisodes,
            newEpisodesCount,
            isUnfinished,
            remainingTimeLabel,
          }),
      episodeBadgeText: isLive
        ? null
        : latestTotalEpisodes > 1
          ? `第 ${record.index}/${latestTotalEpisodes} 集`
          : record.year || null,
      playHref,
      isLive,
    };
  }

  return {
    records,
    orderedRecords,
    buildItem,
    continueWatchingSeries,
    newEpisodeSeries,
  };
}

export function buildContinueWatchingDisplayState(
  playRecords: Record<string, PlayRecord> | null,
  watchingUpdates?: WatchingUpdatesCache | null,
): ContinueWatchingDisplayState {
  const {
    records,
    orderedRecords,
    buildItem,
    continueWatchingSeries,
    newEpisodeSeries,
  } = prepareContinueWatching(playRecords, watchingUpdates);
  let newEpisodeItemCount = 0;
  let unfinishedItemCount = 0;
  const displayItems = orderedRecords.map((record) => {
    const item = buildItem(record);
    if (item.newEpisodesCount > 0) newEpisodeItemCount++;
    if (item.isUnfinished || item.newEpisodesCount > 0) unfinishedItemCount++;
    return item;
  });

  return {
    continueWatchingSeries,
    displayItems,
    newEpisodeSeries,
    records: records.sort((a, b) => (b.save_time || 0) - (a.save_time || 0)),
    newEpisodeItemCount,
    unfinishedItemCount,
  };
}

/**
 * 首屏 HeroCarousel 继续追帧派生：
 * - 统一过滤已彻底看完且无新集更新的记录，避免 100% 看完的影片占据首屏「继续播放」；
 * - 同步使用追更后的最新总集数与剩余时间摘要，并按标题去重。
 */
export function buildHeroContinueItems(
  playRecords: Record<string, PlayRecord> | null,
  watchingUpdates: WatchingUpdatesCache | null | undefined,
  limit: number,
): HeroContinueDisplayItem[] {
  if (!playRecords || limit <= 0) {
    return [];
  }

  const { orderedRecords, buildItem } = prepareContinueWatching(
    playRecords,
    watchingUpdates,
  );
  const items: HeroContinueDisplayItem[] = [];
  const seenTitles = new Set<string>();

  for (const record of orderedRecords) {
    const title = record.title?.trim();
    if (!title || !record.cover || seenTitles.has(title)) continue;
    const item = buildItem(record);
    if (item.isLive || item.isFinished || !item.playHref) continue;

    seenTitles.add(title);
    items.push({
      key: record.key,
      title: record.title,
      poster: record.cover,
      year: record.year,
      doubanId: record.douban_id || undefined,
      episodeLabel:
        item.newEpisodesCount > 0
          ? `第 ${record.index} 集 · 更新至 ${item.latestTotalEpisodes} 集 (+${item.newEpisodesCount})`
          : item.latestTotalEpisodes > 1
            ? `看到第 ${record.index} 集 / 共 ${item.latestTotalEpisodes} 集`
            : item.remainingTimeLabel
              ? `已看 ${item.progress}% · ${item.remainingTimeLabel}`
              : undefined,
      href: item.playHref,
    });
    if (items.length >= limit) break;
  }

  return items;
}
