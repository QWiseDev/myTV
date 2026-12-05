'use client';

import {
  Dispatch,
  MutableRefObject,
  SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { analytics } from '@/lib/analytics';
import { cachedGet } from '@/lib/api-cache.client';
import { replacePlayPageUrl } from '@/lib/play-navigation';
import type { SearchResult } from '@/lib/types';

import {
  ArtPlayerLike,
  clearDanmakuDisplay,
  DanmakuItemLike,
  isDanmakuAbortError,
  renderDanmakuList,
  showDanmakuErrorNotice,
} from '../utils/danmakuRuntime';
import {
  findSourceByIdentity,
  hydrateSourceDetail,
  replaceSourceDetail,
  resolveDoubanId,
} from '../utils/sourceDetails';

export type SourceChangeInitiator = 'user' | 'auto';

export interface SourceChangeOptions {
  /** 发起方：用户手动点击换源，或当前源播放失败后的自动换源 */
  initiatedBy?: SourceChangeInitiator;
}

export interface SourceChangeOwner {
  by: SourceChangeInitiator;
  source: string;
  id: string;
}

interface UseSourceSwitcherParams {
  setVideoLoadingStage: (stage: 'initing' | 'sourceChanging') => void;
  setIsVideoLoading: (loading: boolean) => void;
  lastDanmuLoadKeyRef: MutableRefObject<string>;
  danmuLoadingRef: MutableRefObject<boolean>;
  danmuOperationTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
  episodeSwitchTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
  artPlayerRef: MutableRefObject<ArtPlayerLike | null>;
  currentSourceRef: MutableRefObject<string>;
  currentIdRef: MutableRefObject<string>;
  availableSources: SearchResult[];
  currentEpisodeIndex: number;
  resumeTimeRef: MutableRefObject<number | null>;
  setVideoTitle: (title: string) => void;
  setVideoYear: (year: string) => void;
  setVideoCover: (cover: string) => void;
  setVideoDoubanId: (doubanId: number | null) => void;
  videoDoubanIdRef: MutableRefObject<number | null | undefined>;
  setCurrentSource: (source: string) => void;
  setCurrentId: (id: string) => void;
  setDetail: (detail: SearchResult | null) => void;
  setAvailableSources: Dispatch<SetStateAction<SearchResult[]>>;
  setCurrentEpisodeIndex: (index: number) => void;
  isSourceChangingRef: MutableRefObject<boolean>;
  sourceChangeOwnerRef: MutableRefObject<SourceChangeOwner | null>;
  externalDanmuEnabledRef: MutableRefObject<boolean>;
  loadExternalDanmu: () => Promise<DanmakuItemLike[]>;
  resetDanmuLoadState?: () => void;
}

export function useSourceSwitcher({
  setVideoLoadingStage,
  setIsVideoLoading,
  lastDanmuLoadKeyRef,
  danmuLoadingRef,
  danmuOperationTimeoutRef,
  episodeSwitchTimeoutRef,
  artPlayerRef,
  currentSourceRef,
  currentIdRef,
  availableSources,
  currentEpisodeIndex,
  resumeTimeRef,
  setVideoTitle,
  setVideoYear,
  setVideoCover,
  setVideoDoubanId,
  videoDoubanIdRef,
  setCurrentSource,
  setCurrentId,
  setDetail,
  setAvailableSources,
  setCurrentEpisodeIndex,
  isSourceChangingRef,
  sourceChangeOwnerRef,
  externalDanmuEnabledRef,
  loadExternalDanmu,
  resetDanmuLoadState,
}: UseSourceSwitcherParams) {
  const availableSourcesRef = useRef(availableSources);
  const currentEpisodeIndexRef = useRef(currentEpisodeIndex);
  const deferredDanmuTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const operationGenerationRef = useRef(0);
  const [switchingSourceKey, setSwitchingSourceKey] = useState<string | null>(
    null,
  );
  availableSourcesRef.current = availableSources;
  currentEpisodeIndexRef.current = currentEpisodeIndex;

  useEffect(() => {
    return () => {
      operationGenerationRef.current += 1;
      isSourceChangingRef.current = false;
      sourceChangeOwnerRef.current = null;
      setSwitchingSourceKey(null);
      if (deferredDanmuTimeoutRef.current) {
        clearTimeout(deferredDanmuTimeoutRef.current);
        deferredDanmuTimeoutRef.current = null;
      }
    };
  }, [isSourceChangingRef, sourceChangeOwnerRef]);

  // 换源失败时播放器实例基本都还活着（失败多发生在提交状态之前），
  // 用播放器内提示代替整页 ErrorScreen，保留当前正常播放。
  const showSwitchFailureNotice = useCallback(
    (message: string) => {
      const art = artPlayerRef.current;
      if (art?.notice) {
        art.notice.show = `换源失败：${message}`;
      }
    },
    [artPlayerRef],
  );

  const handleSourceChange = useCallback(
    async (
      newSource: string,
      newId: string,
      newTitle: string,
      options?: SourceChangeOptions,
    ) => {
      const initiatedBy = options?.initiatedBy ?? 'user';
      if (
        isSourceChangingRef.current &&
        sourceChangeOwnerRef.current?.source === newSource &&
        sourceChangeOwnerRef.current?.id === newId
      ) {
        // 正在切换至同一个目标源：忽略重复点击，避免反复取消并重启详情请求；
        // 若原先由自动换源发起而用户主动点击同一目标，则升级归属为 user。
        if (
          initiatedBy === 'user' &&
          sourceChangeOwnerRef.current.by !== 'user'
        ) {
          sourceChangeOwnerRef.current = {
            by: 'user',
            source: newSource,
            id: newId,
          };
        }
        return;
      }
      if (isSourceChangingRef.current && initiatedBy === 'auto') {
        // 自动换源不得打断进行中的切换（尤其是用户手动发起的换源）
        return;
      }
      // 用户手动换源永远优先：走到下面的 ++operationGenerationRef 会作废
      // 进行中的换源任务（含自动换源），使其 hydrate 回调无法再提交状态。

      const sourcePageUrl = new URL(window.location.href);
      if (sourcePageUrl.pathname !== '/play') {
        return;
      }

      const activeEpisodeIndex = currentEpisodeIndexRef.current;
      const targetSourceKey = `${String(newSource)}-${String(newId)}`;

      // 换源尝试埋点：from/to 源名在 lib 层统一脱敏
      analytics.trackFeatureUsage('source_switch', true, {
        from_source: currentSourceRef.current,
        to_source: newSource,
        initiated_by: initiatedBy,
        episode_index: activeEpisodeIndex,
      });

      const operationGeneration = ++operationGenerationRef.current;
      const isCurrentOperation = () =>
        operationGenerationRef.current === operationGeneration;
      const isStillOnSourcePage = () =>
        sourcePageUrl.pathname === '/play' &&
        window.location.pathname === sourcePageUrl.pathname;
      const canCommitOperation = () =>
        isCurrentOperation() && isStillOnSourcePage();
      const abandonOperation = () => {
        if (isCurrentOperation()) {
          isSourceChangingRef.current = false;
          sourceChangeOwnerRef.current = null;
          setSwitchingSourceKey(null);
        }
      };

      try {
        isSourceChangingRef.current = true;
        sourceChangeOwnerRef.current = {
          by: initiatedBy,
          source: newSource,
          id: newId,
        };
        setSwitchingSourceKey(targetSourceKey);

        setVideoLoadingStage('sourceChanging');
        setIsVideoLoading(true);

        if (resetDanmuLoadState) {
          resetDanmuLoadState();
        } else {
          lastDanmuLoadKeyRef.current = '';
          danmuLoadingRef.current = false;
        }

        if (danmuOperationTimeoutRef.current) {
          clearTimeout(danmuOperationTimeoutRef.current);
          danmuOperationTimeoutRef.current = null;
        }
        if (episodeSwitchTimeoutRef.current) {
          clearTimeout(episodeSwitchTimeoutRef.current);
          episodeSwitchTimeoutRef.current = null;
        }
        if (deferredDanmuTimeoutRef.current) {
          clearTimeout(deferredDanmuTimeoutRef.current);
          deferredDanmuTimeoutRef.current = null;
        }

        const artBeforeSwitch = artPlayerRef.current;

        const currentPlayTime = artPlayerRef.current?.currentTime || 0;

        const newDetail = findSourceByIdentity(availableSourcesRef.current, {
          source: newSource,
          id: newId,
        });
        if (!newDetail) {
          isSourceChangingRef.current = false;
          sourceChangeOwnerRef.current = null;
          setSwitchingSourceKey(null);
          setIsVideoLoading(false);
          showSwitchFailureNotice('未找到匹配结果');
          return;
        }

        // 🩹 补全详情：部分源的搜索结果缺失 douban_id，导致演员阵容/短评无法加载
        const resolvedDetail = await hydrateSourceDetail(
          newDetail,
          (source, id) =>
            cachedGet<SearchResult>('/api/detail', {
              source,
              id,
            }),
          {
            onError: (error) =>
              console.warn('补全换源详情失败，继续使用搜索结果:', error),
          },
        );
        if (!canCommitOperation()) {
          abandonOperation();
          return;
        }

        let targetIndex = activeEpisodeIndex;

        if (
          !resolvedDetail.episodes ||
          targetIndex >= resolvedDetail.episodes.length
        ) {
          // 自动容灾换源绝不允许回退到第 1 集（会破坏用户当前观看集数与播放记录），
          // 仅允许用户手动切源时兜底回第 1 集
          if (initiatedBy === 'auto') {
            throw new Error(`目标播放源暂无第 ${activeEpisodeIndex + 1} 集`);
          }
          targetIndex = 0;
        }

        const targetVideoUrl = resolvedDetail.episodes?.[targetIndex]?.trim();
        if (!targetVideoUrl) {
          throw new Error('目标播放源当前集没有可播放地址');
        }
        if (targetIndex !== activeEpisodeIndex) {
          resumeTimeRef.current = 0;
        } else if (
          (!resumeTimeRef.current || resumeTimeRef.current === 0) &&
          currentPlayTime > 1
        ) {
          resumeTimeRef.current = currentPlayTime;
        }

        const resolvedTitle = resolvedDetail.title || newTitle;
        const resolvedDoubanId = resolveDoubanId(
          resolvedDetail,
          videoDoubanIdRef.current,
        );

        if (!canCommitOperation()) {
          abandonOperation();
          return;
        }

        clearDanmakuDisplay(artBeforeSwitch);
        setVideoTitle(resolvedTitle);
        setVideoYear(resolvedDetail.year);
        setVideoCover(resolvedDetail.poster);
        setVideoDoubanId(resolvedDoubanId);
        currentSourceRef.current = newSource;
        currentIdRef.current = newId;
        setCurrentSource(newSource);
        setCurrentId(newId);
        setDetail(resolvedDetail);
        setAvailableSources((sources) => {
          const replacedSources = replaceSourceDetail(sources, resolvedDetail);
          if (
            findSourceByIdentity(replacedSources, {
              source: resolvedDetail.source,
              id: resolvedDetail.id,
            })
          ) {
            return replacedSources;
          }
          return [resolvedDetail, ...replacedSources];
        });
        setCurrentEpisodeIndex(targetIndex);

        const newUrl = new URL(sourcePageUrl.toString());
        newUrl.searchParams.set('source', newSource);
        newUrl.searchParams.set('id', newId);
        newUrl.searchParams.set('title', resolvedTitle);
        if (resolvedDetail.year) {
          newUrl.searchParams.set('year', resolvedDetail.year);
        } else {
          newUrl.searchParams.delete('year');
        }
        // 封面不再进地址栏：由详情接口回填；旧的 poster 参数在此被清掉
        newUrl.searchParams.delete('poster');
        if (resolvedDoubanId > 0) {
          newUrl.searchParams.set('douban_id', String(resolvedDoubanId));
        } else {
          newUrl.searchParams.delete('douban_id');
        }
        newUrl.searchParams.delete('prefer');
        if (!canCommitOperation()) {
          abandonOperation();
          return;
        }
        replacePlayPageUrl(newUrl.toString());
        setSwitchingSourceKey(null);

        deferredDanmuTimeoutRef.current = setTimeout(async () => {
          deferredDanmuTimeoutRef.current = null;
          if (!canCommitOperation()) return;
          const art = artPlayerRef.current;
          // 换源若已重建新播放器实例，则由新实例的 ready 钩子负责加载弹幕，避免双发竞争
          if (!artBeforeSwitch || art !== artBeforeSwitch) {
            return;
          }

          if (
            art?.plugins?.artplayerPluginDanmuku &&
            externalDanmuEnabledRef.current
          ) {
            lastDanmuLoadKeyRef.current = '';
            danmuLoadingRef.current = false;

            try {
              const danmaku = await loadExternalDanmu();
              if (
                !canCommitOperation() ||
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
                !canCommitOperation() ||
                artPlayerRef.current !== art ||
                !externalDanmuEnabledRef.current
              ) {
                return;
              }
              if (isDanmakuAbortError(error)) return;
              console.error('换源后弹幕加载失败:', error);
              showDanmakuErrorNotice(art, error);
            }
          }
        }, 1000);
      } catch (err) {
        if (!isCurrentOperation()) return;
        isSourceChangingRef.current = false;
        sourceChangeOwnerRef.current = null;
        setSwitchingSourceKey(null);
        if (!isStillOnSourcePage()) return;
        setIsVideoLoading(false);
        showSwitchFailureNotice(
          err instanceof Error ? err.message : '换源失败',
        );
        analytics.trackError(
          'source_switch_failed',
          err instanceof Error ? err.message : '换源失败',
          {
            to_source: newSource,
            initiated_by: initiatedBy,
            episode_index: activeEpisodeIndex,
          },
        );
      }
    },
    [
      artPlayerRef,
      currentSourceRef,
      currentIdRef,
      danmuLoadingRef,
      danmuOperationTimeoutRef,
      episodeSwitchTimeoutRef,
      externalDanmuEnabledRef,
      isSourceChangingRef,
      lastDanmuLoadKeyRef,
      loadExternalDanmu,
      resetDanmuLoadState,
      resumeTimeRef,
      setCurrentEpisodeIndex,
      setCurrentId,
      setCurrentSource,
      setDetail,
      setAvailableSources,
      setIsVideoLoading,
      setVideoCover,
      setVideoDoubanId,
      setVideoLoadingStage,
      setVideoTitle,
      setVideoYear,
      showSwitchFailureNotice,
      sourceChangeOwnerRef,
      videoDoubanIdRef,
    ],
  );

  return { handleSourceChange, switchingSourceKey };
}
