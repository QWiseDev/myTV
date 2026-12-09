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
import type { SearchResult } from '@/lib/types';
import { useSyncedRef } from '@/hooks/useSyncedRef';

import {
  ArtPlayerLike,
  clearDanmakuDisplay,
  DanmakuItemLike,
} from '../utils/danmakuRuntime';
import { scheduleDanmakuLoadTask } from '../utils/danmakuScheduler';
import type { SourceChangeOptions } from '../utils/playerTypes';
import { syncPlayRouteUrl } from '../utils/playRouteUrl';
import {
  createRefTimerSlot,
  type PlaySessionTransitions,
} from '../utils/playSession';
import {
  findSourceByIdentity,
  hydrateSourceDetail,
  replaceSourceDetail,
  resolveDoubanId,
} from '../utils/sourceDetails';

export type {
  SourceChangeInitiator,
  SourceChangeOptions,
  SourceChangeOwner,
} from '../utils/playerTypes';

interface UseSourceSwitcherParams {
  setVideoLoadingStage: (stage: 'initing' | 'sourceChanging') => void;
  setIsVideoLoading: (loading: boolean) => void;
  lastDanmuLoadKeyRef: MutableRefObject<string>;
  danmuLoadingRef: MutableRefObject<boolean>;
  artPlayerRef: MutableRefObject<ArtPlayerLike | null>;
  currentSourceRef: MutableRefObject<string>;
  currentIdRef: MutableRefObject<string>;
  availableSources: SearchResult[];
  currentEpisodeIndex: number;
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
  /** 会话状态迁移方法：换源标记、续播点、挂起定时器统一经由它修改 */
  transitions: PlaySessionTransitions;
  externalDanmuEnabledRef: MutableRefObject<boolean>;
  loadExternalDanmu: () => Promise<DanmakuItemLike[]>;
  resetDanmuLoadState?: () => void;
}

export function useSourceSwitcher({
  setVideoLoadingStage,
  setIsVideoLoading,
  lastDanmuLoadKeyRef,
  danmuLoadingRef,
  artPlayerRef,
  currentSourceRef,
  currentIdRef,
  availableSources,
  currentEpisodeIndex,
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
  transitions,
  externalDanmuEnabledRef,
  loadExternalDanmu,
  resetDanmuLoadState,
}: UseSourceSwitcherParams) {
  const availableSourcesRef = useSyncedRef(availableSources);
  const currentEpisodeIndexRef = useSyncedRef(currentEpisodeIndex);
  const deferredDanmuTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const operationGenerationRef = useRef(0);
  const [switchingSourceKey, setSwitchingSourceKey] = useState<string | null>(
    null,
  );

  useEffect(() => {
    return () => {
      operationGenerationRef.current += 1;
      transitions.finishSourceSwitch();
      setSwitchingSourceKey(null);
      if (deferredDanmuTimeoutRef.current) {
        clearTimeout(deferredDanmuTimeoutRef.current);
        deferredDanmuTimeoutRef.current = null;
      }
    };
  }, [transitions]);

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
      const switchOwner = transitions.getSourceSwitchOwner();
      if (
        transitions.isSourceSwitching() &&
        switchOwner?.source === newSource &&
        switchOwner?.id === newId
      ) {
        // 正在切换至同一个目标源：忽略重复点击，避免反复取消并重启详情请求；
        // 若原先由自动换源发起而用户主动点击同一目标，则升级归属为 user。
        if (initiatedBy === 'user') {
          transitions.claimSourceSwitchForUser(newSource, newId);
        }
        return;
      }
      if (transitions.isSourceSwitching() && initiatedBy === 'auto') {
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
          transitions.finishSourceSwitch();
          setSwitchingSourceKey(null);
        }
      };

      try {
        transitions.beginSourceSwitch(initiatedBy, newSource, newId);
        setSwitchingSourceKey(targetSourceKey);

        setVideoLoadingStage('sourceChanging');
        setIsVideoLoading(true);

        if (resetDanmuLoadState) {
          resetDanmuLoadState();
        } else {
          lastDanmuLoadKeyRef.current = '';
          danmuLoadingRef.current = false;
        }

        transitions.clearPendingTimers();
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
          transitions.finishSourceSwitch();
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
          transitions.setResumeTime(0);
        } else if (!transitions.getResumeTime() && currentPlayTime > 1) {
          transitions.setResumeTime(currentPlayTime);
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

        if (!canCommitOperation()) {
          abandonOperation();
          return;
        }
        syncPlayRouteUrl({
          baseUrl: sourcePageUrl.toString(),
          source: newSource,
          id: newId,
          title: resolvedTitle,
          year: resolvedDetail.year,
          doubanId: resolvedDoubanId,
        });
        setSwitchingSourceKey(null);

        // 换源若复用了同一播放器实例（非重建路径），延迟重拉当前源弹幕
        if (artBeforeSwitch) {
          scheduleDanmakuLoadTask({
            delayMs: 1000,
            timer: createRefTimerSlot(deferredDanmuTimeoutRef),
            getArt: () => artPlayerRef.current,
            expectedArt: artBeforeSwitch,
            isEnabled: () => externalDanmuEnabledRef.current,
            isStillValid: canCommitOperation,
            beforeLoad: () => {
              lastDanmuLoadKeyRef.current = '';
              danmuLoadingRef.current = false;
            },
            loadDanmaku: loadExternalDanmu,
            preserveHidden: true,
            showNotice: true,
            errorLogPrefix: '换源后弹幕加载失败:',
          });
        }
      } catch (err) {
        if (!isCurrentOperation()) return;
        transitions.finishSourceSwitch();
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
      availableSourcesRef,
      currentEpisodeIndexRef,
      currentSourceRef,
      currentIdRef,
      danmuLoadingRef,
      externalDanmuEnabledRef,
      lastDanmuLoadKeyRef,
      loadExternalDanmu,
      resetDanmuLoadState,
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
      transitions,
      videoDoubanIdRef,
    ],
  );

  return { handleSourceChange, switchingSourceKey };
}
