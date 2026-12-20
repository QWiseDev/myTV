import type { MutableRefObject } from 'react';

import type { DynamicBufferController } from './dynamicBuffer';
import {
  applyPlayerMediaSwitch,
  shouldRebuildPlayerForMediaSwitch,
  switchPlayerMedia,
} from './playerSwitch';
import {
  MEDIA_LOADING_GRACE_TIMEOUT_MS,
  MEDIA_LOADING_TIMEOUT_MS,
} from './playerTimings';
import type { PlayArtplayer, PlayerSessionHost } from './playerTypes';
import { markSourceFailedAndFindNext } from './sourceFailover';

const VIDEO_HAVE_CURRENT_DATA = 2;

export function isPlaybackAtEpisodeEnd(
  videoEl?: HTMLVideoElement | null,
): boolean {
  if (!videoEl) return false;
  if (videoEl.ended) return true;
  const dur = videoEl.duration || 0;
  const cur = videoEl.currentTime || 0;
  return Number.isFinite(dur) && dur > 0 && cur > 0 && dur - cur <= 15;
}

export interface SourceFailureCoordinator {
  showPlayerNotice: (message: string) => void;
  finishSourceSwitch: (reason: string) => void;
  hasUnfailedAlternativeSource: () => boolean;
  clearMediaLoadingTimeout: () => void;
  handleCurrentSourceFailure: (
    finalNotice: string,
    options?: { allowAutoSwitch?: boolean; resumeTime?: number },
  ) => void;
  scheduleMediaLoadingTimeout: (
    artPlayer: PlayArtplayer,
    graceExtended?: boolean,
  ) => void;
}

/**
 * 媒体加载超时与自动切源协调器：
 * 确保同一次加载失败只触发一次标记与换源，避免 HLS/video/Artplayer 连环报错劫持手动换源。
 */
export function createSourceFailureCoordinator(deps: {
  onTimeout?: (notice: string) => void;
  mediaSession: number;
  mediaSessionRef: MutableRefObject<number>;
  sourceFailureHandledRef: MutableRefObject<boolean>;
  mediaLoadingTimeoutRef: MutableRefObject<ReturnType<
    typeof setTimeout
  > | null>;
  dynamicBufferRef: MutableRefObject<DynamicBufferController | null>;
  latestParamsRef: MutableRefObject<PlayerSessionHost>;
  lazyFailoverSearchAttemptedRef?: MutableRefObject<boolean>;
}): SourceFailureCoordinator {
  const {
    mediaSession,
    mediaSessionRef,
    sourceFailureHandledRef,
    mediaLoadingTimeoutRef,
    dynamicBufferRef,
    latestParamsRef,
    lazyFailoverSearchAttemptedRef,
  } = deps;

  const clearMediaLoadingTimeout = () => {
    if (mediaLoadingTimeoutRef.current) {
      clearTimeout(mediaLoadingTimeoutRef.current);
      mediaLoadingTimeoutRef.current = null;
    }
  };

  const showPlayerNotice = (message: string) => {
    const artPlayer = latestParamsRef.current.artPlayerRef.current;
    if (artPlayer?.notice) {
      artPlayer.notice.show = message;
    }
  };

  const finishSourceSwitch = (_reason: string) => {
    const { isSourceChangingRef, sourceChangeOwnerRef } =
      latestParamsRef.current;
    if (!isSourceChangingRef.current) return;
    isSourceChangingRef.current = false;
    sourceChangeOwnerRef.current = null;
  };

  const hasUnfailedAlternativeSource = () => {
    const active = latestParamsRef.current;
    return active.availableSourcesRef.current.some(
      (s) =>
        !s.failed &&
        !(s.source === active.currentSource && s.id === active.currentId),
    );
  };

  const handleCurrentSourceFailure = (
    finalNotice: string,
    options: { allowAutoSwitch?: boolean; resumeTime?: number } = {},
  ) => {
    if (sourceFailureHandledRef.current) return;
    sourceFailureHandledRef.current = true;
    const allowAutoSwitch = options.allowAutoSwitch ?? true;
    const preservedResumeTime =
      typeof options.resumeTime === 'number' &&
      Number.isFinite(options.resumeTime) &&
      options.resumeTime > 1
        ? options.resumeTime
        : null;
    const activeParams = latestParamsRef.current;
    const activeSource = activeParams.currentSource;
    const activeId = activeParams.currentId;
    const owner = activeParams.sourceChangeOwnerRef.current;
    const isUserSwitchInFlight =
      activeParams.isSourceChangingRef.current && owner?.by === 'user';
    const isUserSwitchTarget =
      !!owner && owner.source === activeSource && owner.id === activeId;
    const { sources, nextSource } = markSourceFailedAndFindNext(
      activeParams.availableSourcesRef.current,
      {
        source: activeSource,
        id: activeId,
      },
      {
        failedUrl: activeParams.videoUrl,
        episodeIndex: activeParams.currentEpisodeIndexRef.current,
      },
    );

    activeParams.availableSourcesRef.current = sources;
    activeParams.setAvailableSources(sources);

    if (isUserSwitchInFlight && !isUserSwitchTarget) {
      showPlayerNotice(finalNotice);
      return;
    }

    finishSourceSwitch('当前源失败');

    if (allowAutoSwitch && nextSource) {
      if (preservedResumeTime !== null && !activeParams.resumeTimeRef.current) {
        activeParams.resumeTimeRef.current = preservedResumeTime;
      }
      activeParams.handleSourceChange(
        nextSource.source,
        nextSource.id,
        nextSource.title,
        {
          initiatedBy: 'auto',
        },
      );
      return;
    }

    // 按需搜源容灾：当初始仅直连单源且本地暂无备源时，失败才按需拉取其他播放源
    if (
      allowAutoSwitch &&
      !nextSource &&
      activeParams.loadAvailableSources &&
      lazyFailoverSearchAttemptedRef &&
      !lazyFailoverSearchAttemptedRef.current
    ) {
      lazyFailoverSearchAttemptedRef.current = true;
      showPlayerNotice('当前源不可用，正在搜索其他播放源...');
      void Promise.resolve(activeParams.loadAvailableSources())
        .then(() => {
          if (mediaSessionRef.current !== mediaSession) return;
          const latest = latestParamsRef.current;
          const latestOwner = latest.sourceChangeOwnerRef.current;
          if (
            latest.isSourceChangingRef.current &&
            latestOwner?.by === 'user'
          ) {
            return;
          }
          const { sources: updatedSources, nextSource: lazyNext } =
            markSourceFailedAndFindNext(
              latest.availableSourcesRef.current,
              {
                source: activeSource,
                id: activeId,
              },
              {
                failedUrl: latest.videoUrl,
                episodeIndex: latest.currentEpisodeIndexRef.current,
              },
            );
          latest.availableSourcesRef.current = updatedSources;
          latest.setAvailableSources(updatedSources);
          if (lazyNext) {
            if (preservedResumeTime !== null && !latest.resumeTimeRef.current) {
              latest.resumeTimeRef.current = preservedResumeTime;
            }
            latest.handleSourceChange(
              lazyNext.source,
              lazyNext.id,
              lazyNext.title,
              {
                initiatedBy: 'auto',
              },
            );
            return;
          }
          showPlayerNotice(finalNotice);
        })
        .catch(() => {
          if (mediaSessionRef.current === mediaSession) {
            showPlayerNotice(finalNotice);
          }
        });
      return;
    }

    showPlayerNotice(finalNotice);
  };

  const scheduleMediaLoadingTimeout = (
    artPlayer: PlayArtplayer,
    graceExtended = false,
  ) => {
    clearMediaLoadingTimeout();

    const timeoutId = setTimeout(
      () => {
        if (mediaLoadingTimeoutRef.current === timeoutId) {
          mediaLoadingTimeoutRef.current = null;
        }
        const activeParams = latestParamsRef.current;
        if (
          mediaSessionRef.current !== mediaSession ||
          activeParams.artPlayerRef.current !== artPlayer ||
          artPlayer.playing
        ) {
          return;
        }

        const mediaVideo = artPlayer.video as HTMLVideoElement | undefined;
        if (
          mediaVideo &&
          mediaVideo.readyState >= VIDEO_HAVE_CURRENT_DATA &&
          mediaVideo.videoWidth > 0
        ) {
          activeParams.setLoading(false);
          activeParams.setIsVideoLoading(false);
          return;
        }

        const bufferSnapshot = dynamicBufferRef.current?.getSnapshot();
        if (!graceExtended && bufferSnapshot?.hasActiveProgress) {
          showPlayerNotice('当前源起播较慢，仍在努力缓冲中...');
          scheduleMediaLoadingTimeout(artPlayer, true);
          return;
        }

        activeParams.setLoading(false);
        activeParams.setIsVideoLoading(false);

        const totalTimeoutSeconds =
          (graceExtended
            ? MEDIA_LOADING_TIMEOUT_MS + MEDIA_LOADING_GRACE_TIMEOUT_MS
            : MEDIA_LOADING_TIMEOUT_MS) / 1000;

        console.error('视频加载超时:', {
          url: activeParams.videoUrl,
          source: activeParams.currentSource,
          id: activeParams.currentId,
          episodeIndex: activeParams.currentEpisodeIndex,
        });

        (deps.onTimeout ?? handleCurrentSourceFailure)(
          `视频加载超时 (${totalTimeoutSeconds}秒)\n地址: ${activeParams.videoUrl}\n\n没有更多播放源了`,
        );
      },
      graceExtended ? MEDIA_LOADING_GRACE_TIMEOUT_MS : MEDIA_LOADING_TIMEOUT_MS,
    );

    mediaLoadingTimeoutRef.current = timeoutId;
  };

  return {
    showPlayerNotice,
    finishSourceSwitch,
    hasUnfailedAlternativeSource,
    clearMediaLoadingTimeout,
    handleCurrentSourceFailure,
    scheduleMediaLoadingTimeout,
  };
}

/**
 * 尝试复用现有 Artplayer 实例执行无重建切源/切集。
 * 返回 `'handled'` 表示已完成切流或已过期无需继续，返回 `'rebuild'` 表示需要销毁并新建实例。
 */
export async function tryReuseExistingPlayer(params: {
  existingArt: PlayArtplayer;
  videoUrl: string;
  currentEpisodeIndex: number;
  isHlsUrl: boolean;
  supportsHlsJs: boolean;
  isCurrentInitialization: () => boolean;
  coordinator: SourceFailureCoordinator;
  activeParams: PlayerSessionHost;
}): Promise<'handled' | 'rebuild'> {
  const {
    existingArt,
    videoUrl,
    currentEpisodeIndex,
    isHlsUrl,
    supportsHlsJs,
    isCurrentInitialization,
    coordinator,
    activeParams,
  } = params;

  if (!isCurrentInitialization()) return 'handled';

  const isEpisodeChange = activeParams.isEpisodeChangingRef.current;
  const isSourceChange = activeParams.isSourceChangingRef.current;

  if (
    shouldRebuildPlayerForMediaSwitch({
      isEpisodeChange,
      isSourceChange,
    }) ||
    activeParams.switchPromiseRef.current ||
    (existingArt.video?.hls && (!isHlsUrl || !supportsHlsJs))
  ) {
    activeParams.switchPromiseRef.current = null;
    activeParams.cleanupPlayer();
    return 'rebuild';
  }

  let switchPromise: ReturnType<typeof switchPlayerMedia> | null = null;
  try {
    coordinator.scheduleMediaLoadingTimeout(existingArt);

    if (existingArt.plugins?.artplayerPluginDanmuku) {
      activeParams.danmuPluginStateRef.current = {
        isHide: existingArt.plugins.artplayerPluginDanmuku.isHide,
        isStop: existingArt.plugins.artplayerPluginDanmuku.isStop,
        option: existingArt.plugins.artplayerPluginDanmuku.option,
      };
    }

    const currentTime = existingArt.currentTime || 0;
    const resumeTime = isEpisodeChange
      ? activeParams.resumeTimeRef.current
      : activeParams.resumeTimeRef.current || currentTime;

    switchPromise = switchPlayerMedia(existingArt, {
      videoUrl,
      title: activeParams.videoTitle,
      poster: activeParams.videoCover,
      episodeIndex: currentEpisodeIndex,
      episodeTitle: activeParams.detail?.episodes_titles?.[currentEpisodeIndex],
      isEpisodeChange,
      resumeTime,
    });

    activeParams.switchPromiseRef.current = switchPromise;
    const switchResult = await switchPromise;
    if (
      !isCurrentInitialization() ||
      activeParams.artPlayerRef.current !== existingArt ||
      activeParams.switchPromiseRef.current !== switchPromise
    ) {
      return 'handled';
    }

    applyPlayerMediaSwitch(existingArt, switchResult);

    if (isEpisodeChange) {
      activeParams.isEpisodeChangingRef.current = false;
    }

    if (existingArt.video) {
      activeParams.ensureVideoSource(
        existingArt.video as HTMLVideoElement,
        videoUrl,
      );
    }

    return 'handled';
  } catch (error) {
    if (
      !isCurrentInitialization() ||
      activeParams.artPlayerRef.current !== existingArt
    ) {
      return 'handled';
    }
    console.warn('Switch方法失败，将重建播放器:', error);
    activeParams.isEpisodeChangingRef.current = false;
    coordinator.clearMediaLoadingTimeout();
    activeParams.cleanupPlayer();
    return 'rebuild';
  } finally {
    if (
      switchPromise &&
      activeParams.switchPromiseRef.current === switchPromise
    ) {
      activeParams.switchPromiseRef.current = null;
    }
  }
}
