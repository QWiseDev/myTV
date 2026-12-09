'use client';

import { MutableRefObject, useEffect, useRef } from 'react';

import type { SearchResult } from '@/lib/types';

import {
  ArtPlayerLike,
  clearDanmakuDisplay,
  DanmakuItemLike,
  DanmakuPluginLike,
} from '../utils/danmakuRuntime';
import { scheduleDanmakuLoadTask } from '../utils/danmakuScheduler';
import type { PlaySessionTransitions } from '../utils/playSession';

type DanmakuPluginStateSnapshot = Pick<
  DanmakuPluginLike,
  'isHide' | 'isStop' | 'option'
>;

interface UseEpisodeDanmuSyncParams {
  detail: SearchResult | null;
  currentEpisodeIndex: number;
  updateVideoUrl: (
    detailData: SearchResult | null,
    episodeIndex: number,
  ) => void | Promise<void>;
  // 会话状态统一通过状态迁移方法读写，不再直接接收裸 ref
  transitions: Pick<
    PlaySessionTransitions,
    'beginEpisodeSwitch' | 'isSourceSwitching' | 'episodeSwitchTimer'
  >;
  lastDanmuLoadKeyRef: MutableRefObject<string>;
  danmuLoadingRef: MutableRefObject<boolean>;
  artPlayerRef: MutableRefObject<ArtPlayerLike | null>;
  danmuPluginStateRef: MutableRefObject<DanmakuPluginStateSnapshot | null>;
  externalDanmuEnabledRef: MutableRefObject<boolean>;
  loadExternalDanmu: () => Promise<DanmakuItemLike[]>;
  resetDanmuLoadState?: () => void;
}

export function useEpisodeDanmuSync({
  detail,
  currentEpisodeIndex,
  updateVideoUrl,
  transitions,
  lastDanmuLoadKeyRef,
  danmuLoadingRef,
  artPlayerRef,
  danmuPluginStateRef,
  externalDanmuEnabledRef,
  loadExternalDanmu,
  resetDanmuLoadState,
}: UseEpisodeDanmuSyncParams) {
  const syncGenerationRef = useRef(0);
  // 追踪当前已同步的播放媒体签名：后台元数据补全（douban_id/desc 等）产生新 detail 引用时，
  // 若实际播放源与当前集地址未变化，则不清空弹幕或误判为切集。
  const lastSyncedMediaKeyRef = useRef<string | null>(null);

  // detail 的简介等字段可以在播放中更新；只有卸载或媒体本身变化才取消当前集的同步。
  useEffect(
    () => () => {
      syncGenerationRef.current += 1;
      lastSyncedMediaKeyRef.current = null;
      transitions.episodeSwitchTimer.clear();
    },
    [transitions],
  );

  useEffect(() => {
    const episodeUrl = detail?.episodes?.[currentEpisodeIndex] || '';
    const mediaKey = detail
      ? `${detail.source}\u0000${detail.id}\u0000${currentEpisodeIndex}\u0000${episodeUrl}`
      : `empty\u0000${currentEpisodeIndex}`;

    if (lastSyncedMediaKeyRef.current === mediaKey) {
      return;
    }
    lastSyncedMediaKeyRef.current = mediaKey;

    const generation = ++syncGenerationRef.current;
    const isCurrentGeneration = () => syncGenerationRef.current === generation;

    transitions.episodeSwitchTimer.clear();

    // 换源进行中时 beginEpisodeSwitch 为空操作（返回 false），与原先的守卫语义一致
    transitions.beginEpisodeSwitch();

    updateVideoUrl(detail, currentEpisodeIndex);

    if (transitions.isSourceSwitching()) {
      return;
    }

    // 切集瞬间立即中止上一集仍在飞行的外部弹幕请求
    if (resetDanmuLoadState) {
      resetDanmuLoadState();
    } else {
      lastDanmuLoadKeyRef.current = '';
      danmuLoadingRef.current = false;
    }

    if (
      externalDanmuEnabledRef.current &&
      artPlayerRef.current &&
      artPlayerRef.current.plugins?.artplayerPluginDanmuku
    ) {
      const plugin = artPlayerRef.current.plugins.artplayerPluginDanmuku;
      danmuPluginStateRef.current = {
        isHide: plugin.isHide,
        isStop: plugin.isStop,
        option: plugin.option,
      };
      clearDanmakuDisplay(artPlayerRef.current);

      scheduleDanmakuLoadTask({
        delayMs: 800,
        timer: transitions.episodeSwitchTimer,
        getArt: () => artPlayerRef.current,
        isEnabled: () => externalDanmuEnabledRef.current,
        isStillValid: isCurrentGeneration,
        loadDanmaku: loadExternalDanmu,
        preserveHidden: true,
        showNotice: true,
        errorLogPrefix: '集数变化后加载外部弹幕失败:',
      });
    }
  }, [
    artPlayerRef,
    currentEpisodeIndex,
    danmuLoadingRef,
    danmuPluginStateRef,
    detail,
    externalDanmuEnabledRef,
    lastDanmuLoadKeyRef,
    loadExternalDanmu,
    resetDanmuLoadState,
    transitions,
    updateVideoUrl,
  ]); // loadExternalDanmu 必须在依赖中，否则会使用过期的闭包导致请求错误集数的弹幕
}
