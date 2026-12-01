'use client';

import { MutableRefObject, useEffect, useRef } from 'react';

import type { SearchResult } from '@/lib/types';

import {
  ArtPlayerLike,
  clearDanmakuDisplay,
  DanmakuItemLike,
  DanmakuPluginLike,
  isDanmakuAbortError,
  renderDanmakuList,
  showDanmakuErrorNotice,
} from '../utils/danmakuRuntime';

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
  isSourceChangingRef: MutableRefObject<boolean>;
  isEpisodeChangingRef: MutableRefObject<boolean>;
  isSkipControllerTriggeredRef: MutableRefObject<boolean>;
  videoEndedHandledRef: MutableRefObject<boolean>;
  lastDanmuLoadKeyRef: MutableRefObject<string>;
  danmuLoadingRef: MutableRefObject<boolean>;
  episodeSwitchTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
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
  isSourceChangingRef,
  isEpisodeChangingRef,
  isSkipControllerTriggeredRef,
  videoEndedHandledRef,
  lastDanmuLoadKeyRef,
  danmuLoadingRef,
  episodeSwitchTimeoutRef,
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
      if (episodeSwitchTimeoutRef.current) {
        clearTimeout(episodeSwitchTimeoutRef.current);
        episodeSwitchTimeoutRef.current = null;
      }
    },
    [episodeSwitchTimeoutRef],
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

    if (episodeSwitchTimeoutRef.current) {
      clearTimeout(episodeSwitchTimeoutRef.current);
      episodeSwitchTimeoutRef.current = null;
    }

    if (!isSourceChangingRef.current) {
      isEpisodeChangingRef.current = true;
      isSkipControllerTriggeredRef.current = false;
      videoEndedHandledRef.current = false;
    }

    updateVideoUrl(detail, currentEpisodeIndex);

    if (isSourceChangingRef.current) {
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

      const timeoutId = setTimeout(async () => {
        const art = artPlayerRef.current;

        try {
          if (
            !externalDanmuEnabledRef.current ||
            !art?.plugins?.artplayerPluginDanmuku
          ) {
            return;
          }

          const danmaku = await loadExternalDanmu();
          if (
            !isCurrentGeneration() ||
            artPlayerRef.current !== art ||
            !externalDanmuEnabledRef.current
          ) {
            return;
          }

          renderDanmakuList(art, danmaku, {
            preserveHidden: true,
            showNotice: true,
          });
        } catch (error) {
          if (
            !isCurrentGeneration() ||
            artPlayerRef.current !== art ||
            !externalDanmuEnabledRef.current
          ) {
            return;
          }
          if (isDanmakuAbortError(error)) return;
          console.error('集数变化后加载外部弹幕失败:', error);
          showDanmakuErrorNotice(art, error);
        } finally {
          if (episodeSwitchTimeoutRef.current === timeoutId) {
            episodeSwitchTimeoutRef.current = null;
          }
        }
      }, 800);
      episodeSwitchTimeoutRef.current = timeoutId;
    }
  }, [
    artPlayerRef,
    currentEpisodeIndex,
    danmuLoadingRef,
    danmuPluginStateRef,
    detail,
    episodeSwitchTimeoutRef,
    externalDanmuEnabledRef,
    isEpisodeChangingRef,
    isSkipControllerTriggeredRef,
    isSourceChangingRef,
    lastDanmuLoadKeyRef,
    loadExternalDanmu,
    resetDanmuLoadState,
    updateVideoUrl,
    videoEndedHandledRef,
  ]); // loadExternalDanmu 必须在依赖中，否则会使用过期的闭包导致请求错误集数的弹幕
}
