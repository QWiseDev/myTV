'use client';

import { MutableRefObject, useCallback, useEffect, useRef } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { generateStorageKey, savePlayRecord } from '@/lib/db.client';
import {
  getOrCreateGuestVisitorId,
  saveGuestPlayRecord,
} from '@/lib/guest-play-records';
import { resolvePlayRecordOriginalEpisodes } from '@/lib/play-record-original-episodes';
import type { PlayRecord, SearchResult } from '@/lib/types';
import { selectUsableImageUrl } from '@/lib/utils';

import type { BangumiDetails, MovieDetails } from '../types';
import type { ArtPlayerLike } from '../utils/danmakuRuntime';
import {
  isNearVideoEnd,
  PLAY_PROGRESS_MIN_DELTA_SECONDS,
} from '../utils/playerTimings';

export type PlayProgressSaveReason =
  | 'interval'
  | 'pause'
  | 'episode'
  | 'visibility'
  | 'unload'
  | 'unmount'
  | 'manual';

export interface SavePlayProgressOptions {
  reason?: PlayProgressSaveReason;
  force?: boolean;
}

export interface CommittedPlayProgress {
  key: string;
  index: number;
  playTime: number;
  at: number;
}

export function shouldSkipProgressSave(
  lastCommitted: CommittedPlayProgress | null,
  payload: PlayProgressPayload,
  options: SavePlayProgressOptions = {},
): boolean {
  if (options.force || !lastCommitted) {
    return false;
  }

  // 换片或换集时必须立即写入
  if (
    lastCommitted.key !== payload.key ||
    lastCommitted.index !== payload.record.index
  ) {
    return false;
  }

  const deltaSeconds = Math.abs(
    payload.record.play_time - lastCommitted.playTime,
  );
  if (options.reason === 'interval') {
    return deltaSeconds < PLAY_PROGRESS_MIN_DELTA_SECONDS;
  }

  // pause / visibility / unload / unmount：进度未明显变化（< 2s）不重复落库
  return deltaSeconds < 2;
}

interface UsePlayProgressOptions {
  artPlayerRef: MutableRefObject<ArtPlayerLike | null>;
  currentSourceRef: MutableRefObject<string>;
  currentIdRef: MutableRefObject<string>;
  videoTitleRef: MutableRefObject<string>;
  videoCover: string;
  videoDoubanIdRef: MutableRefObject<number | null | undefined>;
  detailRef: MutableRefObject<SearchResult | null>;
  playRecords: Record<string, PlayRecord> | null;
  availableSourcesRef: MutableRefObject<SearchResult[]>;
  movieDetails: MovieDetails | null;
  bangumiDetails: BangumiDetails | null;
  currentEpisodeIndexRef: MutableRefObject<number>;
  searchTitle: string;
  lastSaveTimeRef: MutableRefObject<number>;
  releaseWakeLock: () => Promise<void> | void;
  cleanupPlayer: () => void;
  requestWakeLock: () => Promise<void> | void;
}

type PlayProgressPayload = {
  source: string;
  id: string;
  key: string;
  record: PlayRecord;
};

type BuildPlayProgressPayloadOptions = {
  player: ArtPlayerLike | null;
  currentSource: string;
  currentId: string;
  videoTitle: string;
  videoCover: string;
  videoDoubanId: number | null | undefined;
  detail: SearchResult | null;
  playRecords: Record<string, PlayRecord> | null;
  availableSources: SearchResult[];
  movieDetails: MovieDetails | null;
  bangumiDetails: BangumiDetails | null;
  currentEpisodeIndex: number;
  searchTitle: string;
};

export function buildPlayProgressPayload({
  player,
  currentSource,
  currentId,
  videoTitle,
  videoCover,
  videoDoubanId,
  detail,
  playRecords,
  availableSources,
  movieDetails,
  bangumiDetails,
  currentEpisodeIndex,
  searchTitle,
}: BuildPlayProgressPayloadOptions): PlayProgressPayload | null {
  if (!player || !currentSource || !currentId || !detail?.source_name) {
    return null;
  }

  const currentTime = player.currentTime || 0;
  const duration = player.duration || 0;

  if (currentTime < 1 || !duration || isNearVideoEnd(currentTime, duration)) {
    return null;
  }

  const key = generateStorageKey(currentSource, currentId);
  const existingRecord = playRecords?.[key];
  const currentTotalEpisodes = detail.episodes.length || 1;
  const titleToSave =
    videoTitle ||
    detail.title ||
    existingRecord?.title ||
    searchTitle ||
    existingRecord?.search_title ||
    '';

  if (!titleToSave) {
    return null;
  }

  const sourceFromList = availableSources.find(
    (source) => source.source === currentSource && source.id === currentId,
  );
  const remarksToSave = sourceFromList?.remarks || detail.remarks;
  const coverToSave = selectUsableImageUrl(
    bangumiDetails?.images?.large,
    movieDetails?.poster,
    videoCover,
    detail.poster,
    sourceFromList?.poster,
    existingRecord?.cover,
  );

  const record: PlayRecord = {
    title: titleToSave,
    source_name: detail.source_name || existingRecord?.source_name || '',
    year: detail.year || existingRecord?.year || '',
    douban_id: detail.douban_id || videoDoubanId || existingRecord?.douban_id,
    cover: coverToSave,
    index: currentEpisodeIndex + 1,
    total_episodes: currentTotalEpisodes,
    original_episodes: existingRecord?.original_episodes,
    play_time: Math.floor(currentTime),
    total_time: Math.floor(duration),
    // save_time 由服务端打点（客户端时钟不可信），前端不再上报
    search_title: searchTitle || existingRecord?.search_title || titleToSave,
    remarks: remarksToSave,
  };
  record.original_episodes = resolvePlayRecordOriginalEpisodes(
    existingRecord,
    record,
  );

  return {
    source: currentSource,
    id: currentId,
    key,
    record,
  };
}

const GUEST_HEARTBEAT_MIN_INTERVAL_MS = 15_000;

function buildGuestWatchingBody(payload: PlayProgressPayload): string {
  return JSON.stringify({
    visitorId: getOrCreateGuestVisitorId(),
    title: payload.record.title,
    sourceName: payload.record.source_name,
    index: payload.record.index,
    totalEpisodes: payload.record.total_episodes,
    playTime: payload.record.play_time,
    totalTime: payload.record.total_time,
    remarks: payload.record.remarks || '',
  });
}

function sendGuestWatchingHeartbeat(payload: PlayProgressPayload): void {
  if (typeof fetch === 'undefined') return;
  fetch('/api/guest/watching', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: buildGuestWatchingBody(payload),
  }).catch(() => {
    // 访客心跳静默失败，不影响播放
  });
}

function sendGuestWatchingOnUnload(payload: PlayProgressPayload): void {
  const body = buildGuestWatchingBody(payload);

  if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
    const blob = new Blob([body], { type: 'application/json' });
    if (navigator.sendBeacon('/api/guest/watching', blob)) {
      return;
    }
  }

  if (typeof fetch !== 'undefined') {
    fetch('/api/guest/watching', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body,
      keepalive: true,
    }).catch(() => {
      // 访客卸载上报失败静默忽略
    });
  }
}

function sendPlayProgressOnUnload(payload: PlayProgressPayload): void {
  const body = JSON.stringify({
    key: payload.key,
    record: payload.record,
  });

  if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
    const blob = new Blob([body], { type: 'application/json' });
    if (navigator.sendBeacon('/api/playrecords', blob)) {
      return;
    }
  }

  fetch('/api/playrecords', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body,
    keepalive: true,
  }).catch((error) => {
    console.warn('卸载前保存播放进度失败:', error);
  });
}

export function usePlayProgress({
  artPlayerRef,
  currentSourceRef,
  currentIdRef,
  videoTitleRef,
  videoCover,
  videoDoubanIdRef,
  detailRef,
  playRecords,
  availableSourcesRef,
  movieDetails,
  bangumiDetails,
  currentEpisodeIndexRef,
  searchTitle,
  lastSaveTimeRef,
  releaseWakeLock,
  cleanupPlayer,
  requestWakeLock,
}: UsePlayProgressOptions) {
  // Use ref to track playRecords without triggering re-renders of the save function
  const playRecordsRef = useRef(playRecords);
  useEffect(() => {
    playRecordsRef.current = playRecords;
  }, [playRecords]);

  const movieDetailsRef = useRef(movieDetails);
  const bangumiDetailsRef = useRef(bangumiDetails);
  const videoCoverRef = useRef(videoCover);
  useEffect(() => {
    movieDetailsRef.current = movieDetails;
  }, [movieDetails]);
  useEffect(() => {
    bangumiDetailsRef.current = bangumiDetails;
  }, [bangumiDetails]);
  useEffect(() => {
    videoCoverRef.current = videoCover;
  }, [videoCover]);

  // 访客心跳节流：同片同集最小 15s 上报一次，切集/切源立即上报
  const lastGuestHeartbeatRef = useRef<{
    signature: string;
    at: number;
  } | null>(null);
  // 脏检查基线：记录最近一次已提交（或已发起 sendBeacon）的进度，防止暂停→切后台→离页重复落库
  const lastCommittedRef = useRef<CommittedPlayProgress | null>(null);

  const saveCurrentPlayProgress = useCallback(
    async (options: SavePlayProgressOptions = {}) => {
      const payload = buildPlayProgressPayload({
        player: artPlayerRef.current,
        currentSource: currentSourceRef.current,
        currentId: currentIdRef.current,
        videoTitle: videoTitleRef.current,
        videoCover: videoCoverRef.current,
        videoDoubanId: videoDoubanIdRef.current,
        detail: detailRef.current,
        playRecords: playRecordsRef.current,
        availableSources: availableSourcesRef.current,
        movieDetails: movieDetailsRef.current,
        bangumiDetails: bangumiDetailsRef.current,
        currentEpisodeIndex: currentEpisodeIndexRef.current,
        searchTitle,
      });

      if (!payload) return;

      if (shouldSkipProgressSave(lastCommittedRef.current, payload, options)) {
        return;
      }

      const previousCommitted = lastCommittedRef.current;
      const now = Date.now();
      const pendingCommitted: CommittedPlayProgress = {
        key: payload.key,
        index: payload.record.index,
        playTime: payload.record.play_time,
        at: now,
      };
      // 同步占坑，防止同一帧内 pause + visibilitychange + unmount 并发重入
      lastCommittedRef.current = pendingCommitted;
      lastSaveTimeRef.current = now;

      try {
        await savePlayRecord(
          payload.source,
          payload.id,
          payload.record,
          playRecordsRef.current ?? undefined,
        );

        // 访客态同步节流上报实时观看进度（不影响本地保存）
        if (!getAuthInfoFromBrowserCookie()?.username) {
          const signature = `${payload.key}#${payload.record.index}`;
          const prev = lastGuestHeartbeatRef.current;
          if (
            !prev ||
            prev.signature !== signature ||
            now - prev.at >= GUEST_HEARTBEAT_MIN_INTERVAL_MS
          ) {
            lastGuestHeartbeatRef.current = { signature, at: now };
            sendGuestWatchingHeartbeat(payload);
          }
        }
      } catch (err) {
        if (lastCommittedRef.current === pendingCommitted) {
          lastCommittedRef.current = previousCommitted;
        }
        console.error('保存播放进度失败:', err);
      }
    },
    [
      artPlayerRef,
      availableSourcesRef,
      currentEpisodeIndexRef,
      currentIdRef,
      currentSourceRef,
      detailRef,
      videoDoubanIdRef,
      // playRecords removed from dependencies since we use ref
      searchTitle,
      videoTitleRef,
      lastSaveTimeRef,
    ],
  );

  useEffect(() => {
    let unloadSavedAt = 0;

    const saveOnPageExit = () => {
      const now = Date.now();
      // beforeunload 与 pagehide 可能在桌面端连续触发，短窗口内去重避免重复发送 beacon
      if (now - unloadSavedAt < 1000) return;
      const payload = buildPlayProgressPayload({
        player: artPlayerRef.current,
        currentSource: currentSourceRef.current,
        currentId: currentIdRef.current,
        videoTitle: videoTitleRef.current,
        videoCover: videoCoverRef.current,
        videoDoubanId: videoDoubanIdRef.current,
        detail: detailRef.current,
        playRecords: playRecordsRef.current,
        availableSources: availableSourcesRef.current,
        movieDetails: movieDetailsRef.current,
        bangumiDetails: bangumiDetailsRef.current,
        currentEpisodeIndex: currentEpisodeIndexRef.current,
        searchTitle,
      });
      if (!payload) return;
      if (
        shouldSkipProgressSave(lastCommittedRef.current, payload, {
          reason: 'unload',
        })
      ) {
        return;
      }

      unloadSavedAt = now;
      lastCommittedRef.current = {
        key: payload.key,
        index: payload.record.index,
        playTime: payload.record.play_time,
        at: now,
      };
      lastSaveTimeRef.current = now;

      if (getAuthInfoFromBrowserCookie()?.username) {
        sendPlayProgressOnUnload(payload);
      } else {
        // 访客卸载前同步落盘 localStorage，并发送最后一次实时观看信标
        const nextRecords = saveGuestPlayRecord(
          payload.source,
          payload.id,
          payload.record,
        );
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('playRecordsUpdated', {
              detail: nextRecords,
            }),
          );
        }
        sendGuestWatchingOnUnload(payload);
      }
    };

    // beforeunload 期间禁止调用 cleanupPlayer()：若用户取消关闭标签页或仅触发外部协议/附件下载，
    // 页面不会卸载，提前销毁播放器会导致当前播放直接黑屏中断。
    const handleBeforeUnload = () => {
      saveOnPageExit();
      releaseWakeLock();
    };

    // 移动端 Safari / iOS 依赖 pagehide 兜底上报；非 bfcache 真实卸载时同步释放播放器
    const handlePageHide = (event: PageTransitionEvent) => {
      saveOnPageExit();
      releaseWakeLock();
      if (!event.persisted) {
        cleanupPlayer();
      }
    };

    // 顶栏/侧栏/底栏/Logo 调用 saveProgressBeforeNavigation 时同步派发该事件，立即发送信标避免进度丢失
    const handleSavePlayProgressEvent = () => {
      saveOnPageExit();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void saveCurrentPlayProgress({ reason: 'visibility' });
        releaseWakeLock();
      } else if (document.visibilityState === 'visible') {
        if (artPlayerRef.current && !artPlayerRef.current.paused) {
          requestWakeLock();
        }
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('savePlayProgress', handleSavePlayProgressEvent);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener(
        'savePlayProgress',
        handleSavePlayProgressEvent,
      );
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    artPlayerRef,
    availableSourcesRef,
    cleanupPlayer,
    currentEpisodeIndexRef,
    currentIdRef,
    currentSourceRef,
    detailRef,
    lastSaveTimeRef,
    releaseWakeLock,
    requestWakeLock,
    saveCurrentPlayProgress,
    searchTitle,
    videoDoubanIdRef,
    videoTitleRef,
  ]);

  return { saveCurrentPlayProgress };
}
