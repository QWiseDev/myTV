import { type MutableRefObject, useEffect, useRef } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import {
  generateStorageKey,
  getAllPlayRecords,
  getPlayRecordByKey,
  savePlayRecord,
} from '@/lib/db.client';
import { getOrCreateGuestVisitorId } from '@/lib/guest-play-records';
import {
  LIVE_BADGE_LABEL,
  LIVE_PLAY_RECORD_MIN_SECONDS,
} from '@/lib/live-play-record';
import type { PlayRecord } from '@/lib/types';
import { IMAGE_PLACEHOLDER_URL } from '@/lib/utils';

import type { LiveChannel, LiveSource } from './useLiveSources';

interface LivePlayerRefLike {
  video?: HTMLVideoElement;
}

export interface UseLivePlayProgressOptions {
  artPlayerRef: MutableRefObject<LivePlayerRefLike | null>;
  currentSource: LiveSource | null;
  currentChannel: LiveChannel | null;
}

const SAVE_INTERVAL_SECONDS = 30;
const FLUSH_MIN_DELTA_SECONDS = 5;
const TICK_INTERVAL_MS = 1000;
const MAX_TICK_DELTA_SECONDS = 2;

function buildLiveRecordPayload(
  source: LiveSource,
  channel: LiveChannel,
  playTimeSeconds: number,
): {
  storageSource: string;
  storageId: string;
  key: string;
  record: PlayRecord;
} {
  const storageSource = `live_${source.key}`;
  const storageId = `live_${channel.id}`;
  const cover = channel.logo
    ? `/api/proxy/logo?url=${encodeURIComponent(channel.logo)}&source=${source.key}`
    : IMAGE_PLACEHOLDER_URL;

  return {
    storageSource,
    storageId,
    key: generateStorageKey(storageSource, storageId),
    record: {
      title: channel.name,
      source_name: source.name,
      cover,
      year: '',
      index: 1,
      total_episodes: 1,
      play_time: Math.max(
        LIVE_PLAY_RECORD_MIN_SECONDS,
        Math.floor(playTimeSeconds),
      ),
      total_time: 0,
      search_title: channel.name,
      remarks: LIVE_BADGE_LABEL,
      origin: 'live',
    },
  };
}

function sendGuestLiveHeartbeat(record: PlayRecord, useBeacon: boolean): void {
  const body = JSON.stringify({
    visitorId: getOrCreateGuestVisitorId(),
    title: record.title,
    sourceName: record.source_name,
    index: record.index,
    totalEpisodes: record.total_episodes,
    playTime: record.play_time,
    totalTime: record.total_time,
    remarks: record.remarks || LIVE_BADGE_LABEL,
  });

  if (useBeacon && typeof navigator !== 'undefined' && navigator.sendBeacon) {
    const blob = new Blob([body], { type: 'application/json' });
    if (navigator.sendBeacon('/api/guest/watching', blob)) {
      return;
    }
  }

  if (typeof fetch !== 'undefined') {
    fetch('/api/guest/watching', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: useBeacon,
    }).catch(() => undefined);
  }
}

function sendLiveRecordOnUnload(key: string, record: PlayRecord): void {
  const body = JSON.stringify({ key, record });

  if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
    const blob = new Blob([body], { type: 'application/json' });
    if (navigator.sendBeacon('/api/playrecords', blob)) {
      return;
    }
  }

  if (typeof fetch !== 'undefined') {
    fetch('/api/playrecords', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
  }
}

/**
 * 直播频道观看时长追踪与播放记录保存：
 * - 仅在播放器实际处于播放态时累加当前频道观看秒数；
 * - 达到 3 分钟（180s）门槛后才首次落库，随后每 30 秒及切台/离页时更新，
 *   避免快速换台污染观看历史、继续观看与播放统计。
 */
export function useLivePlayProgress({
  artPlayerRef,
  currentSource,
  currentChannel,
}: UseLivePlayProgressOptions): void {
  const sessionRef = useRef<{
    source: LiveSource | null;
    channel: LiveChannel | null;
    basePlayTime: number;
    watchedSeconds: number;
    lastSavedWatchedSeconds: number;
  }>({
    source: null,
    channel: null,
    basePlayTime: 0,
    watchedSeconds: 0,
    lastSavedWatchedSeconds: 0,
  });

  useEffect(() => {
    if (!currentSource || !currentChannel) {
      return undefined;
    }

    let cancelled = false;
    const storageSource = `live_${currentSource.key}`;
    const storageId = `live_${currentChannel.id}`;

    sessionRef.current = {
      source: currentSource,
      channel: currentChannel,
      basePlayTime: 0,
      watchedSeconds: 0,
      lastSavedWatchedSeconds: 0,
    };

    // 加载该频道已有累计时长，使播放统计中的总观看时长按次累加
    if (typeof getPlayRecordByKey === 'function') {
      const loadPrevious = async () => {
        const current = await getPlayRecordByKey(storageSource, storageId);
        if (current || cancelled || !currentChannel.legacyId) return current;
        // 仅首次写入稳定 ID 时兼容旧版序号键，旧序号必须同时匹配频道名。
        const prefix = generateStorageKey(
          storageSource,
          'live_' + currentSource.key + '-',
        );
        const entries = Object.entries(await getAllPlayRecords());
        return entries.find(
          ([key, record]) =>
            key.startsWith(prefix) &&
            /^\d+$/.test(key.slice(prefix.length)) &&
            record.title === currentChannel.name,
        )?.[1];
      };
      loadPrevious()
        .then((existing) => {
          if (cancelled || !existing) return;
          if (
            typeof existing.play_time === 'number' &&
            Number.isFinite(existing.play_time) &&
            existing.play_time > 0
          ) {
            sessionRef.current.basePlayTime = Math.floor(existing.play_time);
          }
        })
        .catch(() => undefined);
    }

    const persistCurrentSession = (mode: 'normal' | 'unload') => {
      const session = sessionRef.current;
      if (!session.source || !session.channel) return;
      if (session.watchedSeconds < LIVE_PLAY_RECORD_MIN_SECONDS) return;

      const deltaSinceLastSave =
        session.watchedSeconds - session.lastSavedWatchedSeconds;
      if (
        session.lastSavedWatchedSeconds > 0 &&
        deltaSinceLastSave <
          (mode === 'unload' ? FLUSH_MIN_DELTA_SECONDS : SAVE_INTERVAL_SECONDS)
      ) {
        return;
      }

      session.lastSavedWatchedSeconds = session.watchedSeconds;
      const totalPlayTime = session.basePlayTime + session.watchedSeconds;
      const payload = buildLiveRecordPayload(
        session.source,
        session.channel,
        totalPlayTime,
      );

      const isLoggedIn = Boolean(getAuthInfoFromBrowserCookie()?.username);
      if (mode === 'unload' && isLoggedIn) {
        sendLiveRecordOnUnload(payload.key, payload.record);
        return;
      }

      void savePlayRecord(
        payload.storageSource,
        payload.storageId,
        payload.record,
      ).catch(() => undefined);

      if (!isLoggedIn) {
        sendGuestLiveHeartbeat(payload.record, mode === 'unload');
      }
    };

    let lastTickAt = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const deltaSeconds = Math.min(
        MAX_TICK_DELTA_SECONDS,
        Math.max(0, (now - lastTickAt) / 1000),
      );
      lastTickAt = now;

      const video = artPlayerRef.current?.video;
      if (!video || video.paused || video.ended || video.readyState < 2) {
        return;
      }

      sessionRef.current.watchedSeconds += deltaSeconds;
      persistCurrentSession('normal');
    }, TICK_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistCurrentSession('unload');
      } else {
        lastTickAt = Date.now();
      }
    };

    const handlePageHide = () => {
      persistCurrentSession('unload');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      persistCurrentSession('unload');
    };
  }, [artPlayerRef, currentSource, currentChannel]);
}
