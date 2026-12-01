'use client';

import { MutableRefObject, useCallback, useEffect, useRef } from 'react';

import { analytics } from '@/lib/analytics';
import {
  danmakuMediaKey,
  fetchSharedDanmakuSelection,
  readDanmakuSelection,
} from '@/lib/danmaku';

import {
  ArtPlayerLike,
  clearDanmakuDisplay,
  createDanmakuLoadManager,
  createDanmakuRequest,
  DanmakuItemLike,
  isDanmakuAbortError,
  renderDanmakuList,
  resetDanmakuDisplaySettings,
  showDanmakuErrorNotice,
} from '../utils/danmakuRuntime';
import { writeExternalDanmuPref } from '../utils/danmuPreference';

interface UseDanmuControllerParams {
  artPlayerRef: MutableRefObject<ArtPlayerLike | null>;
  danmuOperationTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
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
  danmuLoadingRef: MutableRefObject<boolean>;
  lastDanmuLoadKeyRef: MutableRefObject<string>;
  currentSourceRef: MutableRefObject<string>;
  danmuEpisodeOffsetRef?: MutableRefObject<number>;
  canUseSharedCacheRef?: MutableRefObject<boolean>;
}

export function useDanmuController({
  artPlayerRef,
  danmuOperationTimeoutRef,
  externalDanmuEnabledRef,
  setExternalDanmuEnabled,
  videoTitleRef,
  videoYearRef,
  videoDoubanIdRef,
  videoUrlRef,
  currentEpisodeIndexRef, // 🔧 新增
  episodeTitleRef,
  variantEpisodeRef,
  danmuLoadingRef,
  lastDanmuLoadKeyRef,
  currentSourceRef,
  danmuEpisodeOffsetRef,
  canUseSharedCacheRef,
}: UseDanmuControllerParams) {
  const loadManagerRef = useRef(createDanmakuLoadManager());

  const loadGenerationRef = useRef(0);

  const resetDanmuLoadState = useCallback(() => {
    loadGenerationRef.current += 1;
    loadManagerRef.current.reset();
    danmuLoadingRef.current = false;
    lastDanmuLoadKeyRef.current = '';
  }, [danmuLoadingRef, lastDanmuLoadKeyRef]);

  // 组件卸载时立即中止在飞的 30s 外部弹幕请求，释放连接与服务端抓取资源
  useEffect(() => {
    const manager = loadManagerRef.current;
    return () => {
      loadGenerationRef.current += 1;
      manager.reset();
    };
  }, []);

  const loadExternalDanmu = useCallback(
    async function loadCurrentDanmu(): Promise<DanmakuItemLike[]> {
      if (!externalDanmuEnabledRef.current) return [];
      const generation = ++loadGenerationRef.current;
      const getInput = () => ({
        enabled: externalDanmuEnabledRef.current,
        videoTitle: videoTitleRef.current,
        videoYear: videoYearRef.current,
        videoDoubanId: videoDoubanIdRef.current,
        videoUrl: videoUrlRef.current,
        episodeIndex: currentEpisodeIndexRef.current,
        episodeOffset: danmuEpisodeOffsetRef?.current ?? 0,
        episodeTitle: episodeTitleRef.current,
        variantEpisode: variantEpisodeRef.current,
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

      const loadPromise = loadManagerRef.current.load(requestInput);
      const requestKey = loadManagerRef.current.activeKey;
      lastDanmuLoadKeyRef.current = requestKey;

      try {
        const danmaku = await loadPromise;
        if (metadataChanged()) return loadCurrentDanmu();

        analytics.trackFeatureUsage('danmu_loaded', true, {
          count: danmaku.length,
          duration_ms: Date.now() - danmuLoadStartedAt,
          manual_selected: Boolean(manualEpisodeId),
        });

        return danmaku;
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
        const activeKey = loadManagerRef.current.activeKey;
        if (!activeKey || activeKey === requestKey) {
          danmuLoadingRef.current = false;
        }
      }
    },
    [
      currentSourceRef,
      currentEpisodeIndexRef,
      danmuEpisodeOffsetRef,
      canUseSharedCacheRef,
      episodeTitleRef,
      variantEpisodeRef,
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
      if (danmuOperationTimeoutRef.current) {
        clearTimeout(danmuOperationTimeoutRef.current);
      }

      const wasEnabled = externalDanmuEnabledRef.current;
      loadGenerationRef.current += 1;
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

      danmuOperationTimeoutRef.current = setTimeout(async () => {
        const art = artPlayerRef.current;
        const plugin = art?.plugins?.artplayerPluginDanmuku;
        if (!plugin) return;

        try {
          if (!nextState) {
            resetDanmuLoadState();
            clearDanmakuDisplay(art, { hide: true });
            if (art.notice) {
              art.notice.show = '外部弹幕已关闭';
            }
            return;
          }

          const danmaku = await loadExternalDanmu();
          if (
            !externalDanmuEnabledRef.current ||
            artPlayerRef.current !== art
          ) {
            return;
          }

          renderDanmakuList(art, danmaku, {
            preserveHidden: wasEnabled,
            showNotice: true,
          });
        } catch (error) {
          if (
            !externalDanmuEnabledRef.current ||
            artPlayerRef.current !== art
          ) {
            return;
          }
          if (isDanmakuAbortError(error)) return;
          console.error('弹幕开关操作失败:', error);
          showDanmakuErrorNotice(art, error);
        }
      }, 300);
    },
    [
      artPlayerRef,
      danmuOperationTimeoutRef,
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
