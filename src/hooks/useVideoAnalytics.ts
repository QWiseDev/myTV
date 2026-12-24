import { useCallback, useEffect, useRef } from 'react';

import { useAnalytics } from './useAnalytics';
import { useSyncedRef } from './useSyncedRef';

interface VideoAnalyticsOptions {
  videoId: string;
  videoTitle: string;
  videoType?: 'movie' | 'tv' | 'episode' | 'live';
  source?: string;
  duration?: number;
}

/**
 * 视频分析 Hook
 * 自动追踪视频播放相关事件
 */
export function useVideoAnalytics(options: VideoAnalyticsOptions) {
  const {
    trackVideoPlay,
    trackVideoPause,
    trackVideoComplete,
    trackVideoFavorite,
    trackVideoShare,
    trackVideoDownload,
    trackError,
    trackVideoLoadTime,
  } = useAnalytics();

  const startTimeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const hasTrackedCompleteRef = useRef<boolean>(false);
  const totalWatchTimeRef = useRef<number>(0);

  const { videoId, videoTitle, videoType, source, duration } = options;

  // 追踪视频开始播放
  const trackPlay = useCallback(
    (position = 0, quality?: string) => {
      if (!isPlayingRef.current) {
        startTimeRef.current = Date.now();
        isPlayingRef.current = true;

        trackVideoPlay({
          videoId,
          videoTitle,
          videoType,
          source,
          duration,
          position,
          quality,
        });
      }
    },
    [videoId, videoTitle, videoType, source, duration, trackVideoPlay],
  );

  // 追踪视频暂停
  const trackPause = useCallback(
    (position = 0) => {
      if (isPlayingRef.current) {
        const watchTime = Date.now() - startTimeRef.current;
        totalWatchTimeRef.current += watchTime;
        isPlayingRef.current = false;

        trackVideoPause({
          videoId,
          videoTitle,
          videoType,
          position,
          duration: totalWatchTimeRef.current,
        });
      }
    },
    [videoId, videoTitle, videoType, trackVideoPause],
  );

  const getCurrentSessionTime = useCallback(
    () => (isPlayingRef.current ? Date.now() - startTimeRef.current : 0),
    [],
  );
  const getTotalWatchTime = useCallback(
    () => totalWatchTimeRef.current + getCurrentSessionTime(),
    [getCurrentSessionTime],
  );

  // 追踪视频完成
  const trackComplete = useCallback(() => {
    if (!hasTrackedCompleteRef.current) {
      hasTrackedCompleteRef.current = true;

      trackVideoComplete({
        videoId,
        videoTitle,
        videoType,
        duration: getTotalWatchTime(),
      });
    }
  }, [videoId, videoTitle, videoType, trackVideoComplete, getTotalWatchTime]);

  // 追踪视频收藏
  const trackFavorite = useCallback(() => {
    trackVideoFavorite({
      videoId,
      videoTitle,
      videoType,
      action: 'add',
    });
  }, [videoId, videoTitle, videoType, trackVideoFavorite]);

  // 追踪取消收藏（此前被误记为分享事件）
  const trackUnfavorite = useCallback(() => {
    trackVideoFavorite({
      videoId,
      videoTitle,
      videoType,
      action: 'remove',
    });
  }, [videoId, videoTitle, videoType, trackVideoFavorite]);

  // 追踪视频分享
  const trackShare = useCallback(
    (platform: 'wechat' | 'weibo' | 'qq' | 'link' | 'other') => {
      trackVideoShare({
        videoId,
        videoTitle,
        videoType,
        platform,
      });
    },
    [videoId, videoTitle, videoType, trackVideoShare],
  );

  // 追踪视频下载
  const trackDownload = useCallback(
    (quality: string) => {
      trackVideoDownload({
        videoId,
        videoTitle,
        videoType,
        quality,
      });
    },
    [videoId, videoTitle, videoType, trackVideoDownload],
  );

  // 追踪视频加载时间
  const trackLoadTime = useCallback(
    (loadTime: number, quality?: string) => {
      trackVideoLoadTime(loadTime, videoId, quality);
    },
    [videoId, trackVideoLoadTime],
  );

  // 追踪播放错误
  const trackPlaybackError = useCallback(
    (
      errorType: string,
      errorMessage: string,
      context?: Record<string, unknown>,
    ) => {
      trackError('video_playback_error', errorMessage, {
        error_type: errorType,
        video_id: videoId,
        video_title: videoTitle,
        video_type: videoType,
        position: context?.position || 0,
        quality: context?.quality,
        source,
        ...context,
      });
    },
    [videoId, videoTitle, videoType, source, trackError],
  );

  // 监听视频进度（用于自动完成检测）
  const trackProgress = useCallback(
    (currentTime: number) => {
      // 如果视频时长未知或为0，跳过完成检测
      if (!duration || duration <= 0) return;

      // 播放到95%时认为是完成
      const progressPercentage = currentTime / duration;
      if (progressPercentage >= 0.95 && !hasTrackedCompleteRef.current) {
        trackComplete();
      }
    },
    [duration, trackComplete],
  );

  const trackPauseRef = useSyncedRef(trackPause);

  // 仅在组件真正卸载时若仍在播放才记录暂停，避免换源/详情补全重跑 cleanup 误发暂停
  useEffect(() => {
    const invokePause = () => {
      if (isPlayingRef.current) {
        trackPauseRef.current();
      }
    };
    return () => {
      invokePause();
    };
  }, [trackPauseRef]);

  return {
    trackPlay,
    trackPause,
    trackComplete,
    trackFavorite,
    trackUnfavorite,
    trackShare,
    trackDownload,
    trackLoadTime,
    trackPlaybackError,
    trackProgress,

    // 统计信息
    getTotalWatchTime,
    getCurrentSessionTime,
    isPlaying: () => isPlayingRef.current,
  };
}
