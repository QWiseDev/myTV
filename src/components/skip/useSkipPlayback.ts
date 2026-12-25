/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { EpisodeSkipConfig, SkipSegment } from '@/lib/db.client';

import { resolveEffectiveSkipSegments } from './skipConfigUtils';
import type { SkipBatchSettings } from './types';

interface UseSkipPlaybackOptions {
  source: string;
  id: string;
  episodeIndex: number;
  artPlayerRef: React.MutableRefObject<any>;
  playerInstanceId: number;
  duration: number;
  skipConfigLoaded: boolean;
  skipConfig: EpisodeSkipConfig | null;
  batchSettings: SkipBatchSettings;
  onNextEpisode?: () => void;
}

export function useSkipPlayback({
  source,
  id,
  episodeIndex,
  artPlayerRef,
  playerInstanceId,
  duration,
  skipConfigLoaded,
  skipConfig,
  batchSettings,
  onNextEpisode,
}: UseSkipPlaybackOptions) {
  const [showSkipButton, setShowSkipButton] = useState(false);
  const [currentSkipSegment, setCurrentSkipSegment] =
    useState<SkipSegment | null>(null);

  const skipTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastProcessedSegmentRef = useRef<{
    type: string;
    episodeId: string;
  } | null>(null);
  const episodeSwitchCooldownRef = useRef<number>(0);

  const clearSkipTimeout = useCallback(() => {
    if (skipTimeoutRef.current) {
      clearTimeout(skipTimeoutRef.current);
      skipTimeoutRef.current = null;
    }
  }, []);

  const handleAutoSkip = useCallback(
    (segment: SkipSegment) => {
      if (!artPlayerRef.current) return;

      if (
        segment.type === 'ending' &&
        segment.autoNextEpisode &&
        onNextEpisode
      ) {
        if (!artPlayerRef.current.paused) {
          artPlayerRef.current.pause();
        }
        if (artPlayerRef.current.notice) {
          artPlayerRef.current.notice.show = '自动跳转下一集';
        }
        episodeSwitchCooldownRef.current = Date.now();
        onNextEpisode();
      } else {
        if (
          segment.type === 'ending' &&
          !onNextEpisode &&
          duration > 0 &&
          segment.end >= duration - 1
        ) {
          setCurrentSkipSegment(null);
          return;
        }
        const targetTime =
          duration > 0
            ? Math.min(segment.end + 1, Math.max(0, duration - 0.5))
            : segment.end + 1;
        artPlayerRef.current.currentTime = targetTime;
        if (artPlayerRef.current.notice) {
          const segmentName = segment.type === 'opening' ? '片头' : '片尾';
          artPlayerRef.current.notice.show = `自动跳过${segmentName}`;
        }
      }

      setCurrentSkipSegment(null);
    },
    [artPlayerRef, duration, onNextEpisode],
  );

  const effectiveSegments = useMemo(
    () =>
      resolveEffectiveSkipSegments({
        skipConfigLoaded,
        skipConfig,
        batchSettings,
        duration,
      }),
    [skipConfigLoaded, skipConfig, batchSettings, duration],
  );

  const checkSkipSegment = useCallback(
    (time: number) => {
      const cooldownTime = 3000;
      const timeSinceSwitch = Date.now() - episodeSwitchCooldownRef.current;
      if (
        episodeSwitchCooldownRef.current > 0 &&
        timeSinceSwitch < cooldownTime
      ) {
        return;
      }

      const currentSegment = effectiveSegments.find(
        (segment) =>
          time >= segment.start &&
          time <= segment.end &&
          !(
            segment.type === 'ending' &&
            !onNextEpisode &&
            duration > 0 &&
            segment.end >= duration - 1
          ),
      );

      const currentEpisodeId = `${source}_${id}_${episodeIndex}`;
      const lastProcessed = lastProcessedSegmentRef.current;

      if (currentSegment && currentSegment.type !== currentSkipSegment?.type) {
        if (
          lastProcessed &&
          lastProcessed.type === currentSegment.type &&
          lastProcessed.episodeId === currentEpisodeId
        ) {
          return;
        }

        setCurrentSkipSegment(currentSegment);

        const shouldAutoSkip = currentSegment.autoSkip !== false;
        if (shouldAutoSkip) {
          lastProcessedSegmentRef.current = {
            type: currentSegment.type,
            episodeId: currentEpisodeId,
          };
          handleAutoSkip(currentSegment);
          setShowSkipButton(false);
        } else {
          lastProcessedSegmentRef.current = {
            type: currentSegment.type,
            episodeId: currentEpisodeId,
          };
          setShowSkipButton(true);

          clearSkipTimeout();
          skipTimeoutRef.current = setTimeout(() => {
            skipTimeoutRef.current = null;
            setShowSkipButton(false);
            setCurrentSkipSegment(null);
          }, 8000);
        }
      } else if (!currentSegment && currentSkipSegment?.type) {
        setCurrentSkipSegment(null);
        setShowSkipButton(false);
        clearSkipTimeout();
      }
    },
    [
      id,
      episodeIndex,
      source,
      duration,
      onNextEpisode,
      effectiveSegments,
      currentSkipSegment?.type,
      handleAutoSkip,
      clearSkipTimeout,
    ],
  );

  const handleSkip = useCallback(() => {
    if (!currentSkipSegment || !artPlayerRef.current) return;

    if (currentSkipSegment.type === 'ending' && onNextEpisode) {
      setShowSkipButton(false);
      setCurrentSkipSegment(null);
      clearSkipTimeout();

      if (!artPlayerRef.current.paused) {
        artPlayerRef.current.pause();
      }
      if (artPlayerRef.current.notice) {
        artPlayerRef.current.notice.show = '正在播放下一集...';
      }

      episodeSwitchCooldownRef.current = Date.now();
      onNextEpisode();
      return;
    }

    const targetTime =
      duration > 0
        ? Math.min(currentSkipSegment.end + 1, Math.max(0, duration - 0.5))
        : currentSkipSegment.end + 1;
    artPlayerRef.current.currentTime = targetTime;
    setShowSkipButton(false);
    setCurrentSkipSegment(null);
    clearSkipTimeout();

    if (artPlayerRef.current.notice) {
      const segmentName =
        currentSkipSegment.type === 'opening' ? '片头' : '片尾';
      artPlayerRef.current.notice.show = `已跳过${segmentName}`;
    }
  }, [
    currentSkipSegment,
    artPlayerRef,
    duration,
    onNextEpisode,
    clearSkipTimeout,
  ]);

  // 换集时清理跳过按钮展示状态
  const episodeKey = `${source}\u0000${id}\u0000${episodeIndex}`;
  const [prevEpisodeKey, setPrevEpisodeKey] = useState(episodeKey);
  if (prevEpisodeKey !== episodeKey) {
    setPrevEpisodeKey(episodeKey);
    setShowSkipButton(false);
    setCurrentSkipSegment(null);
  }

  const checkCurrentPlayerTime = useCallback(() => {
    const player = artPlayerRef.current;
    const time =
      player?.currentTime ||
      player?.video?.currentTime ||
      player?.$video?.currentTime ||
      0;

    if (time > 0) {
      checkSkipSegment(time);
    }
  }, [artPlayerRef, checkSkipSegment]);

  const checkCurrentPlayerTimeRef = useRef(checkCurrentPlayerTime);
  useEffect(() => {
    checkCurrentPlayerTimeRef.current = checkCurrentPlayerTime;
  }, [checkCurrentPlayerTime]);

  // 监听播放器时间变化，依赖 playerInstanceId 确保换源重建 Artplayer 后重绑到新实例
  useEffect(() => {
    let stopped = false;
    let waitTimer: NodeJS.Timeout | null = null;
    let detachTimeUpdate: (() => void) | null = null;
    let attempts = 0;
    const MAX_ATTEMPTS = 60;

    const waitForPlayer = () => {
      if (stopped) return;

      const player = artPlayerRef.current;
      if (!player?.on) {
        if (attempts++ < MAX_ATTEMPTS) {
          waitTimer = setTimeout(waitForPlayer, 500);
        }
        return;
      }

      const handleTimeUpdate = () => {
        checkCurrentPlayerTimeRef.current();
      };
      const handleReady = () => {
        if (!stopped) checkCurrentPlayerTimeRef.current();
      };
      player.on('video:timeupdate', handleTimeUpdate);
      detachTimeUpdate = () => {
        player.off?.('video:timeupdate', handleTimeUpdate);
        player.off?.('ready', handleReady);
      };

      if (player.isReady) {
        checkCurrentPlayerTimeRef.current();
      } else {
        player.once?.('ready', handleReady);
      }
    };

    waitForPlayer();

    return () => {
      stopped = true;
      if (waitTimer) {
        clearTimeout(waitTimer);
      }
      detachTimeUpdate?.();
    };
  }, [artPlayerRef, playerInstanceId, source, id, episodeIndex]);

  // 切集重置已处理标记并进入 3s 冷却时间
  useEffect(() => {
    lastProcessedSegmentRef.current = null;
    episodeSwitchCooldownRef.current = Date.now();
    clearSkipTimeout();
  }, [source, id, episodeIndex, clearSkipTimeout]);

  // 组件卸载时清理定时器
  useEffect(() => {
    return () => {
      clearSkipTimeout();
    };
  }, [clearSkipTimeout]);

  return {
    showSkipButton,
    currentSkipSegment,
    handleSkip,
  };
}
