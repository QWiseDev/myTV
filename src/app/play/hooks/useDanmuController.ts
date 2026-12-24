'use client';

import { MutableRefObject, useCallback, useEffect, useRef } from 'react';

import { analytics } from '@/lib/analytics';
import {
  applyDanmakuTimeOffset,
  danmakuMediaKey,
  fetchSharedDanmakuSelection,
  readDanmakuSelection,
  readDanmakuTimeOffset,
} from '@/lib/danmaku';

import { getDevicePerformance } from '../utils/danmakuConfig';
import {
  ArtPlayerLike,
  clearDanmakuDisplay,
  createDanmakuLoadManager,
  createDanmakuRequest,
  DanmakuItemLike,
  isDanmakuAbortError,
  resetDanmakuDisplaySettings,
} from '../utils/danmakuRuntime';
import { runDanmakuLoadAndRender } from '../utils/danmakuScheduler';
import { writeExternalDanmuPref } from '../utils/danmuPreference';
import type { TimerSlot } from '../utils/playSession';

interface UseDanmuControllerParams {
  isMobile?: boolean;
  artPlayerRef: MutableRefObject<ArtPlayerLike | null>;
  /** 弹幕开关防抖定时器槽（来自 transitions.danmuOperationTimer） */
  danmuOperationTimer: TimerSlot;
  externalDanmuEnabledRef: MutableRefObject<boolean>;
  setExternalDanmuEnabled: (enabled: boolean) => void;
  videoTitleRef: MutableRefObject<string>;
  videoYearRef: MutableRefObject<string | undefined>;
  videoDoubanIdRef: MutableRefObject<number | null | undefined>;
  videoUrlRef: MutableRefObject<string>;
  currentEpisodeIndexRef: MutableRefObject<number>; // 🔧 新增：使用 ref 获取最新集数
  /** 本地集名（综艺智能匹配：日期/版式/序数打分用） */
  episodeTitleRef: MutableRefObject<string>;
  /** 本地集名在同版式内的序数（从 1 起） */
  variantEpisodeRef: MutableRefObject<number>;
  /** 单集电影标记（用于避免 match 强拼集号） */
  isMovieRef?: MutableRefObject<boolean>;
  danmuLoadingRef: MutableRefObject<boolean>;
  lastDanmuLoadKeyRef: MutableRefObject<string>;
  currentSourceRef: MutableRefObject<string>;
  danmuEpisodeOffsetRef?: MutableRefObject<number>;
  canUseSharedCacheRef?: MutableRefObject<boolean>;
}

export function useDanmuController({
  isMobile = false,
  artPlayerRef,
  danmuOperationTimer,
  externalDanmuEnabledRef,
  setExternalDanmuEnabled,
  videoTitleRef,
  videoYearRef,
  videoDoubanIdRef,
  videoUrlRef,
  currentEpisodeIndexRef, // 🔧 新增
  episodeTitleRef,
  variantEpisodeRef,
  isMovieRef,
  danmuLoadingRef,
  lastDanmuLoadKeyRef,
  currentSourceRef,
  danmuEpisodeOffsetRef,
  canUseSharedCacheRef,
}: UseDanmuControllerParams) {
  const loadManagerRef = useRef<ReturnType<
    typeof createDanmakuLoadManager
  > | null>(null);
  const getLoadManager = useCallback(() => {
    if (!loadManagerRef.current) {
      loadManagerRef.current = createDanmakuLoadManager();
    }
    return loadManagerRef.current;
  }, []);

  const loadGenerationRef = useRef(0);

  const resetDanmuLoadState = useCallback(() => {
    loadGenerationRef.current += 1;
    loadManagerRef.current?.reset();
    danmuLoadingRef.current = false;
    lastDanmuLoadKeyRef.current = '';
  }, [danmuLoadingRef, lastDanmuLoadKeyRef]);

  // 组件卸载时立即中止在飞的 30s 外部弹幕请求，释放连接与服务端抓取资源
  useEffect(() => {
    return () => {
      loadGenerationRef.current += 1;
      loadManagerRef.current?.reset();
    };
  }, []);

  const loadExternalDanmu = useCallback(
    async function loadCurrentDanmu(): Promise<DanmakuItemLike[]> {
      if (!externalDanmuEnabledRef.current) return [];
      const generation = ++loadGenerationRef.current;
      const reducedDensity =
        isMobile || getDevicePerformance(isMobile).level === 'low';
      const getInput = () => ({
        enabled: externalDanmuEnabledRef.current,
        reducedDensity,
        videoTitle: videoTitleRef.current,
        videoYear: videoYearRef.current,
        videoDoubanId: videoDoubanIdRef.current,
        videoUrl: videoUrlRef.current,
        episodeIndex: currentEpisodeIndexRef.current,
        episodeOffset: danmuEpisodeOffsetRef?.current ?? 0,
        episodeTitle: episodeTitleRef.current,
        variantEpisode: variantEpisodeRef.current,
        isMovie: isMovieRef?.current === true,
        source: currentSourceRef.current,
        allowRemoteCache: canUseSharedCacheRef?.current !== false,
      });
      const input = getInput();
      const mediaKey = danmakuMediaKey(
        input.videoTitle,
        input.videoYear,
        input.videoDoubanId,
      );
      const selectionEpisode = input.episodeIndex + input.episodeOffset;
      const localId = readDanmakuSelection(
        mediaKey,
        selectionEpisode,
      )?.episodeId;
      const shared =
        !localId && input.allowRemoteCache
          ? await fetchSharedDanmakuSelection(mediaKey, selectionEpisode)
          : null;
      const manualEpisodeId = localId ?? shared?.episodeId;
      const requestInput = { ...input, manualEpisodeId };
      const requestKeyAtStart = createDanmakuRequest(requestInput)?.key;
      const metadataChanged = () => {
        const current = getInput();
        if (
          generation !== loadGenerationRef.current ||
          !current.enabled ||
          current.source !== input.source ||
          current.videoUrl !== input.videoUrl ||
          current.episodeIndex !== input.episodeIndex ||
          current.episodeOffset !== input.episodeOffset ||
          current.videoTitle !== input.videoTitle ||
          (input.videoDoubanId &&
            current.videoDoubanId !== input.videoDoubanId) ||
          readDanmakuSelection(mediaKey, selectionEpisode)?.episodeId !==
            localId
        ) {
          throw new DOMException('弹幕请求已取消', 'AbortError');
        }
        // 同一播放地址在详情补全后可能获得豆瓣 ID 或集名，用新匹配条件重新加载。
        return (
          createDanmakuRequest({ ...current, manualEpisodeId })?.key !==
          requestKeyAtStart
        );
      };
      if (metadataChanged()) return loadCurrentDanmu();

      danmuLoadingRef.current = true;

      // 弹幕加载埋点：耗时 / 条数 / 失败（缓存命中与真实请求一并统计）
      const danmuLoadStartedAt = Date.now();

      const loadManager = getLoadManager();
      const loadPromise = loadManager.load(requestInput);
      const requestKey = loadManager.activeKey;
      lastDanmuLoadKeyRef.current = requestKey;

      try {
        const danmaku = await loadPromise;
        if (metadataChanged()) return loadCurrentDanmu();

        analytics.trackFeatureUsage('danmu_loaded', true, {
          count: danmaku.length,
          duration_ms: Date.now() - danmuLoadStartedAt,
          manual_selected: Boolean(manualEpisodeId),
        });

        const getTimeOffset = () =>
          readDanmakuTimeOffset(mediaKey, selectionEpisode);
        const art = artPlayerRef.current;
        if (!art) return applyDanmakuTimeOffset(danmaku, getTimeOffset());
        return (
          loadManager.watchPlayback(
            art,
            () =>
              generation === loadGenerationRef.current &&
              externalDanmuEnabledRef.current &&
              artPlayerRef.current === art &&
              currentEpisodeIndexRef.current === input.episodeIndex &&
              currentSourceRef.current === input.source &&
              videoUrlRef.current === input.videoUrl,
            getTimeOffset,
          ) ?? applyDanmakuTimeOffset(danmaku, getTimeOffset())
        );
      } catch (error) {
        if (isDanmakuAbortError(error)) {
          throw error;
        }
        analytics.trackError(
          'danmu_load_failed',
          error instanceof Error ? error.message : '弹幕加载失败',
          { duration_ms: Date.now() - danmuLoadStartedAt },
        );
        console.error('加载外部弹幕失败:', error);
        throw error;
      } finally {
        const activeKey = loadManagerRef.current?.activeKey;
        if (!activeKey || activeKey === requestKey) {
          danmuLoadingRef.current = false;
        }
      }
    },
    [
      artPlayerRef,
      getLoadManager,
      isMobile,
      currentSourceRef,
      currentEpisodeIndexRef,
      danmuEpisodeOffsetRef,
      canUseSharedCacheRef,
      episodeTitleRef,
      variantEpisodeRef,
      isMovieRef,
      danmuLoadingRef,
      externalDanmuEnabledRef,
      videoDoubanIdRef,
      videoTitleRef,
      videoYearRef,
      videoUrlRef,
      lastDanmuLoadKeyRef,
    ],
  );

  const handleDanmuOperationOptimized = useCallback(
    (nextState: boolean) => {
      danmuOperationTimer.clear();

      const wasEnabled = externalDanmuEnabledRef.current;
      if (nextState) loadGenerationRef.current += 1;
      else resetDanmuLoadState();
      externalDanmuEnabledRef.current = nextState;
      setExternalDanmuEnabled(nextState);
      try {
        artPlayerRef.current?.setting?.update?.({
          name: 'external-danmu',
          tooltip: nextState ? '已开启' : '已关闭',
        });
      } catch {
        /* 设置项未挂载时忽略 */
      }

      writeExternalDanmuPref(nextState);

      danmuOperationTimer.set(
        setTimeout(async () => {
          const art = artPlayerRef.current;
          const plugin = art?.plugins?.artplayerPluginDanmuku;
          if (!plugin) return;

          if (!nextState) {
            clearDanmakuDisplay(art, { hide: true });
            if (art.notice) {
              art.notice.show = '外部弹幕已关闭';
            }
            return;
          }

          await runDanmakuLoadAndRender({
            getArt: () => artPlayerRef.current,
            expectedArt: art,
            isEnabled: () => externalDanmuEnabledRef.current,
            isStillValid: () => true,
            loadDanmaku: loadExternalDanmu,
            preserveHidden: wasEnabled,
            showNotice: true,
            errorLogPrefix: '弹幕开关操作失败:',
          });
        }, 300),
      );
    },
    [
      artPlayerRef,
      danmuOperationTimer,
      loadExternalDanmu,
      resetDanmuLoadState,
      setExternalDanmuEnabled,
      externalDanmuEnabledRef,
    ],
  );

  const resetDanmakuSettings = useCallback(() => {
    resetDanmakuDisplaySettings(artPlayerRef.current, {
      preserveHidden: !externalDanmuEnabledRef.current,
    });
    if (artPlayerRef.current?.notice) {
      artPlayerRef.current.notice.show = '已重置弹幕样式与屏蔽设置';
    }
  }, [artPlayerRef, externalDanmuEnabledRef]);

  return {
    handleDanmuOperationOptimized,
    loadExternalDanmu,
    resetDanmuLoadState,
    resetDanmakuSettings,
  };
}
