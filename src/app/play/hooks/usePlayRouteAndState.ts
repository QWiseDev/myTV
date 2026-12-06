'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { generateStorageKey } from '@/lib/db.client';
import type { PlayRecord } from '@/lib/types';
import { isUsableImageUrl, selectUsableImageUrl } from '@/lib/utils';
import { useBackToTopController } from '@/hooks/useBackToTopController';
import { useSyncedRef } from '@/hooks/useSyncedRef';

import { useSite } from '@/components/SiteProvider';

import { usePlayerState } from './usePlayerState';
import { readExternalDanmuPref } from '../utils/danmuPreference';

/**
 * 播放页路由参数解析、持久化偏好初始化、统一播放器状态派生与页面标题同步。
 */
export function usePlayRouteAndState(
  playRecords: Record<string, PlayRecord> | null | undefined,
) {
  const searchParams = useSearchParams();
  const routeQuery = searchParams.toString();
  const routeParams = useMemo(() => {
    const params = new URLSearchParams(routeQuery);
    const doubanId = parseInt(params.get('douban_id') || '0', 10) || 0;

    return {
      source: params.get('source') || '',
      id: params.get('id') || '',
      title: params.get('title') || '',
      year: params.get('year') || '',
      poster: params.get('poster') || '',
      doubanId,
      searchTitle: params.get('stitle') || '',
      searchType: params.get('stype') || '',
      fallbackSource: params.get('fsource') || '',
      fallbackId: params.get('fid') || '',
      needPrefer: params.get('prefer') === 'true',
    };
  }, [routeQuery]);

  const initialExternalDanmuEnabled = useMemo(() => {
    // 默认开启外部弹幕；仅当用户显式关闭过（localStorage 为 'false'）才默认关闭
    const pref = readExternalDanmuPref();
    return pref === null ? true : pref;
  }, []);

  const { state, actions } = usePlayerState({
    video: {
      title: routeParams.title,
      year: routeParams.year,
      cover: routeParams.poster,
      source: routeParams.source,
      id: routeParams.id,
      doubanId: routeParams.doubanId,
      searchTitle: routeParams.searchTitle,
      url: '',
    },
    player: {
      loading: true,
      error: null,
      loadingStage:
        routeParams.source && routeParams.id ? 'fetching' : 'searching',
      loadingMessage:
        routeParams.source && routeParams.id
          ? '正在获取剧集信息'
          : '正在匹配高清播放线路',
      speedTestProgress: null,
    },
    playback: {
      currentEpisode: 0,
      duration: 0,
    },
    ui: {
      isSkipSettingOpen: false,
      showBackToTop: false,
    },
    details: {
      movie: null,
      bangumi: null,
      loadingMovie: false,
      loadingBangumi: false,
    },
    danmaku: {
      enabled: initialExternalDanmuEnabled,
    },
  });

  const setVideoTitle = useCallback(
    (title: string) => actions.setVideoInfo({ title }),
    [actions],
  );
  const setVideoYear = useCallback(
    (year: string) => actions.setVideoInfo({ year }),
    [actions],
  );
  const setVideoCover = useCallback(
    (cover: string) => actions.setVideoInfo({ cover }),
    [actions],
  );
  const setVideoDoubanId = useCallback(
    (doubanId: number | null) => actions.setVideoInfo({ doubanId }),
    [actions],
  );
  const setCurrentSource = useCallback(
    (source: string) => actions.setVideoInfo({ source }),
    [actions],
  );
  const setCurrentId = useCallback(
    (id: string) => actions.setVideoInfo({ id }),
    [actions],
  );
  const setVideoDuration = useCallback(
    (duration: number) => actions.setPlaybackInfo({ duration }),
    [actions],
  );

  const { showBackToTop, isSkipSettingOpen } = state.ui;
  const setIsSkipSettingOpen = useCallback(
    (open: boolean) => {
      if (open !== isSkipSettingOpen) actions.toggleSkipSetting();
    },
    [actions, isSkipSettingOpen],
  );
  const { scrollToTop } = useBackToTopController({
    setShowBackToTop: actions.toggleBackToTop,
  });

  const setExternalDanmuEnabled = useCallback(
    (enabled: boolean) => actions.setDanmakuConfig({ enabled }),
    [actions],
  );

  // 去广告开关（从 localStorage 继承，默认 true）
  const [blockAdEnabled, setBlockAdEnabled] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const v = localStorage.getItem('enable_blockad');
      if (v !== null) return v === 'true';
    }
    return true;
  });

  // 优选和测速开关（默认关闭以加速首屏加载）
  const [optimizationEnabled] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('enableOptimization');
      if (saved !== null) {
        try {
          return JSON.parse(saved);
        } catch {
          /* ignore */
        }
      }
    }
    return false;
  });

  const routePlayRecord = useMemo(() => {
    if (!routeParams.source || !routeParams.id) return null;
    return (
      playRecords?.[generateStorageKey(routeParams.source, routeParams.id)] ||
      null
    );
  }, [playRecords, routeParams.id, routeParams.source]);

  // 播放记录封面兜底：记录就绪而详情接口未返回时，先把记录里的封面用起来
  const videoCover = state.video.cover;
  useEffect(() => {
    const recordCover = selectUsableImageUrl(routePlayRecord?.cover);
    if (recordCover && !isUsableImageUrl(videoCover)) {
      setVideoCover(recordCover);
    }
  }, [routePlayRecord?.cover, videoCover, setVideoCover]);

  const [needPrefer, setNeedPrefer] = useState(routeParams.needPrefer);
  const needPreferRef = useSyncedRef(needPrefer);
  useEffect(() => {
    setNeedPrefer(routeParams.needPrefer);
  }, [
    routeParams.id,
    routeParams.needPrefer,
    routeParams.searchTitle,
    routeParams.source,
    routeParams.title,
  ]);

  return {
    routeParams,
    routePlayRecord,
    state,
    actions,
    setVideoTitle,
    setVideoYear,
    setVideoCover,
    setVideoDoubanId,
    setCurrentSource,
    setCurrentId,
    setVideoDuration,
    showBackToTop,
    isSkipSettingOpen,
    setIsSkipSettingOpen,
    scrollToTop,
    setExternalDanmuEnabled,
    blockAdEnabled,
    setBlockAdEnabled,
    optimizationEnabled,
    needPreferRef,
    setNeedPrefer,
  };
}

/** 浏览器标签页标题跟随当前播放内容，离开播放页时恢复站名 */
export function usePlayDocumentTitle(params: {
  videoTitle: string;
  episodeTitle: string;
  currentEpisodeIndex: number;
  totalEpisodes: number;
}) {
  const { siteName } = useSite();
  const { videoTitle, episodeTitle, currentEpisodeIndex, totalEpisodes } =
    params;

  useEffect(() => {
    if (videoTitle) {
      document.title = episodeTitle
        ? `${videoTitle} ${episodeTitle}`
        : totalEpisodes > 1
          ? `${videoTitle} 第${currentEpisodeIndex + 1}集`
          : videoTitle;
    }
    return () => {
      document.title = siteName;
    };
  }, [videoTitle, episodeTitle, currentEpisodeIndex, totalEpisodes, siteName]);
}
