import { useCallback, useEffect, useRef } from 'react';

import { useAnalytics } from './useAnalytics';
import { useSyncedRef } from './useSyncedRef';
import { useVideoAnalytics } from './useVideoAnalytics';

// Network Information API（实验性，标准 DOM 类型未包含此接口）
interface NetworkInformation extends EventTarget {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}
type NavigatorWithConnection = Navigator & { connection: NetworkInformation };

interface PlayPageAnalyticsOptions {
  videoId: string;
  videoTitle: string;
  videoType?: 'movie' | 'tv' | 'episode' | 'live';
  source?: string;
  duration?: number;
  episodeNumber?: number;
  seasonNumber?: number;
  seriesId?: string;
}

/**
 * 播放页面专用埋点 Hook
 */
export function usePlayPageAnalytics(options: PlayPageAnalyticsOptions) {
  const { trackPageView, trackFeatureUsage, trackError, trackConversion } =
    useAnalytics();

  const {
    trackPlay,
    trackPause,
    trackComplete,
    trackFavorite,
    trackUnfavorite,
    trackShare,
    trackDownload,
    trackProgress,
    getTotalWatchTime,
    getCurrentSessionTime,
  } = useVideoAnalytics(options);

  // 页面状态 refs
  const playStartTimeRef = useRef<number>(0);
  const lastQualityChangeRef = useRef<string>('');
  const qualityChangeCountRef = useRef<number>(0);
  const bufferCountRef = useRef<number>(0);
  const errorCountRef = useRef<number>(0);
  const subtitleEnabledRef = useRef<boolean>(false);
  const playbackSpeedRef = useRef<number>(1);
  const volumeLevelRef = useRef<number>(1);
  const isFullscreenRef = useRef<boolean>(false);
  // 控件事件节流（音量/倍速拖动会连发）
  const lastEmitAtRef = useRef<Record<string, number>>({});

  const shouldEmit = useCallback((key: string, intervalMs = 500) => {
    const now = Date.now();
    if (now - (lastEmitAtRef.current[key] || 0) < intervalMs) {
      return false;
    }
    lastEmitAtRef.current[key] = now;
    return true;
  }, []);

  const {
    videoId,
    videoTitle,
    videoType,
    episodeNumber,
    seasonNumber,
    seriesId,
  } = options;

  const lastTrackedPageKeyRef = useRef<string>('');

  // 页面访问埋点（按 source+videoId 去重，避免详情异步补全或标题变化触发重复 PV）
  useEffect(() => {
    if (!videoId) return;
    const pageKey = `${options.source || ''}::${videoId}`;
    if (lastTrackedPageKeyRef.current === pageKey) return;
    lastTrackedPageKeyRef.current = pageKey;

    trackPageView('video_play_page', '播放页', {
      video_id: videoId,
      video_type: videoType,
      episode_number: episodeNumber,
      season_number: seasonNumber,
      series_id: seriesId,
      source: options.source,
      referrer: document.referrer,
    });
  }, [
    trackPageView,
    videoId,
    videoType,
    episodeNumber,
    seasonNumber,
    seriesId,
    options.source,
  ]);

  // 播放/暂停已由 video_play / video_pause 事件承载，这里不再重复上报

  // 播放事件
  const handlePlay = useCallback(
    (position = 0, quality?: string) => {
      playStartTimeRef.current = Date.now();
      trackPlay(position, quality);
    },
    [trackPlay],
  );

  const handlePause = useCallback(
    (position = 0) => {
      trackPause(position);
    },
    [trackPause],
  );

  const handleSeek = useCallback(
    (fromPosition: number, toPosition: number) => {
      trackFeatureUsage('player_seek', true, {
        video_id: videoId,
        from_position: fromPosition,
        to_position: toPosition,
        seek_distance: Math.abs(toPosition - fromPosition),
        total_watch_time: getCurrentSessionTime(),
      });
    },
    [videoId, getCurrentSessionTime, trackFeatureUsage],
  );

  const handleQualityChange = useCallback(
    (fromQuality: string, toQuality: string, auto = false) => {
      lastQualityChangeRef.current = toQuality;
      qualityChangeCountRef.current++;
      trackFeatureUsage('quality_change', true, {
        video_id: videoId,
        from_quality: fromQuality,
        to_quality: toQuality,
        auto_switch: auto,
        user_initiated: !auto,
        position: getCurrentSessionTime(),
      });
    },
    [videoId, getCurrentSessionTime, trackFeatureUsage],
  );

  // 缓冲事件
  const handleBufferStart = useCallback(() => {
    bufferCountRef.current++;
    trackFeatureUsage('buffer_start', true, {
      video_id: videoId,
      buffer_count: bufferCountRef.current,
      position: getCurrentSessionTime(),
    });
  }, [videoId, getCurrentSessionTime, trackFeatureUsage]);

  const handleBufferEnd = useCallback(
    (duration: number) => {
      trackFeatureUsage('buffer_end', true, {
        video_id: videoId,
        buffer_duration: duration,
        position: getCurrentSessionTime(),
      });
    },
    [videoId, getCurrentSessionTime, trackFeatureUsage],
  );

  // 字幕相关
  const handleSubtitleToggle = useCallback(
    (enabled: boolean, language?: string) => {
      subtitleEnabledRef.current = enabled;
      trackFeatureUsage('subtitle_toggle', true, {
        video_id: videoId,
        enabled,
        language: language || 'unknown',
        position: getCurrentSessionTime(),
      });
    },
    [videoId, getCurrentSessionTime, trackFeatureUsage],
  );

  const handleSubtitleChange = useCallback(
    (language: string) => {
      trackFeatureUsage('subtitle_change', true, {
        video_id: videoId,
        language,
        position: getCurrentSessionTime(),
      });
    },
    [videoId, getCurrentSessionTime, trackFeatureUsage],
  );

  // 播放速度
  const handleSpeedChange = useCallback(
    (newSpeed: number) => {
      const oldSpeed = playbackSpeedRef.current;
      playbackSpeedRef.current = newSpeed;
      if (!shouldEmit('speed') || oldSpeed === newSpeed) return;
      trackFeatureUsage('playback_speed_change', true, {
        video_id: videoId,
        new_speed: newSpeed,
        old_speed: oldSpeed,
        position: getCurrentSessionTime(),
      });
    },
    [videoId, getCurrentSessionTime, trackFeatureUsage, shouldEmit],
  );

  // 音量控制
  const handleVolumeChange = useCallback(
    (newVolume: number) => {
      volumeLevelRef.current = newVolume;
      if (!shouldEmit('volume')) return;
      trackFeatureUsage('volume_change', true, {
        video_id: videoId,
        new_volume: newVolume,
        position: getCurrentSessionTime(),
      });
    },
    [videoId, getCurrentSessionTime, trackFeatureUsage, shouldEmit],
  );

  // 全屏切换
  const handleFullscreenToggle = useCallback(
    (isFullscreen: boolean) => {
      isFullscreenRef.current = isFullscreen;
      if (!shouldEmit('fullscreen')) return;
      trackFeatureUsage('fullscreen_toggle', true, {
        video_id: videoId,
        is_fullscreen: isFullscreen,
        position: getCurrentSessionTime(),
      });
    },
    [videoId, getCurrentSessionTime, trackFeatureUsage, shouldEmit],
  );

  // 错误处理
  const handlePlayerError = useCallback(
    (
      errorType: string,
      errorMessage: string,
      context?: Record<string, unknown>,
    ) => {
      errorCountRef.current++;
      trackError('player_error', errorMessage, {
        error_type: errorType,
        video_id: videoId,
        video_title: videoTitle,
        position: getCurrentSessionTime(),
        error_count: errorCountRef.current,
        quality: lastQualityChangeRef.current,
        ...context,
      });
    },
    [videoId, videoTitle, getCurrentSessionTime, trackError],
  );

  const handleNetworkError = useCallback(
    (
      errorType: 'network' | 'timeout' | 'server_error',
      details?: Record<string, unknown>,
    ) => {
      trackError('network_error', `Network error: ${errorType}`, {
        error_type: errorType,
        video_id: videoId,
        video_title: videoTitle,
        position: getCurrentSessionTime(),
        connection_type: getConnectionType(),
        ...details,
      });
    },
    [videoId, videoTitle, getCurrentSessionTime, trackError],
  );

  // 用户互动
  const handleLike = useCallback(() => {
    trackFeatureUsage('video_like', true, {
      video_id: videoId,
      video_title: videoTitle,
      position: getCurrentSessionTime(),
    });
  }, [videoId, videoTitle, getCurrentSessionTime, trackFeatureUsage]);

  const handleDislike = useCallback(() => {
    trackFeatureUsage('video_dislike', true, {
      video_id: videoId,
      video_title: videoTitle,
      position: getCurrentSessionTime(),
    });
  }, [videoId, videoTitle, getCurrentSessionTime, trackFeatureUsage]);

  const handleReport = useCallback(
    (reason: string, description?: string) => {
      trackFeatureUsage('video_report', true, {
        video_id: videoId,
        video_title: videoTitle,
        reason,
        description,
        position: getCurrentSessionTime(),
      });
    },
    [videoId, videoTitle, getCurrentSessionTime, trackFeatureUsage],
  );

  // 相关内容点击
  const handleRelatedContentClick = useCallback(
    (relatedVideoId: string, relatedVideoTitle: string, position: number) => {
      trackFeatureUsage('related_content_click', true, {
        video_id: videoId,
        related_video_id: relatedVideoId,
        related_video_title: relatedVideoTitle,
        position_in_list: position,
        watch_duration: getCurrentSessionTime(),
      });
    },
    [videoId, getCurrentSessionTime, trackFeatureUsage],
  );

  // 用 ref 镜像高频/延迟变化字段，避免 duration 异步更新触发 effect cleanup 误报 play_session_end
  const durationRef = useSyncedRef(options.duration);

  // 会话结束统计
  const trackSessionEnd = useCallback(() => {
    const totalWatchTime = getTotalWatchTime();
    const sessionDuration =
      playStartTimeRef.current > 0 ? Date.now() - playStartTimeRef.current : 0;
    const currentDuration = durationRef.current;
    // totalWatchTime 为毫秒，currentDuration 为秒，需先统一单位再计算完成率
    const totalWatchSeconds = totalWatchTime / 1000;
    const completionRate =
      currentDuration && currentDuration > 0
        ? Math.min((totalWatchSeconds / currentDuration) * 100, 100)
        : 0;

    trackFeatureUsage('play_session_end', true, {
      video_id: videoId,
      total_watch_time: totalWatchTime,
      session_duration: sessionDuration,
      completion_rate: completionRate,
      buffer_count: bufferCountRef.current,
      error_count: errorCountRef.current,
      quality_changes_count: qualityChangeCountRef.current,
      last_quality: lastQualityChangeRef.current,
      subtitles_used: subtitleEnabledRef.current,
      last_playback_speed: playbackSpeedRef.current,
      last_volume: volumeLevelRef.current,
      fullscreen_used: isFullscreenRef.current,
    });

    // 转化事件 - 如果观看时长超过阈值
    if (completionRate >= 50) {
      trackConversion({
        eventName: 'high_engagement_watch',
        step: 'watch_50_percent',
        success: true,
        metadata: {
          video_id: videoId,
          completion_rate: completionRate,
          watch_time: totalWatchTime,
        },
      });
    }
  }, [
    durationRef,
    videoId,
    getTotalWatchTime,
    trackFeatureUsage,
    trackConversion,
  ]);

  const trackSessionEndRef = useSyncedRef(trackSessionEnd);

  // 页面离开时触发：beforeunload 阶段请求不可靠，改用 visibilitychange/pagehide
  // 仅在真正挂载/卸载时绑定，避免中间状态变动在 cleanup 阶段误报会话结束
  useEffect(() => {
    const invokeSessionEnd = () => {
      trackSessionEndRef.current();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        invokeSessionEnd();
      }
    };
    const handlePageHide = () => {
      invokeSessionEnd();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      invokeSessionEnd();
    };
  }, [trackSessionEndRef]);

  return {
    // 播放控制
    handlePlay,
    handlePause,
    handleSeek,
    handleQualityChange,

    // 缓冲和错误
    handleBufferStart,
    handleBufferEnd,
    handlePlayerError,
    handleNetworkError,

    // 用户界面
    handleSubtitleToggle,
    handleSubtitleChange,
    handleSpeedChange,
    handleVolumeChange,
    handleFullscreenToggle,

    // 用户互动
    handleLike,
    handleDislike,
    handleReport,
    handleRelatedContentClick,

    // 视频操作
    trackFavorite,
    trackUnfavorite,
    trackShare,
    trackDownload,

    // 统计信息
    getTotalWatchTime,
    getCurrentSessionTime,
    trackProgress,
    trackComplete,
  };
}

// 辅助函数
function getConnectionType(): string {
  if (typeof navigator !== 'undefined' && 'connection' in navigator) {
    const connection = (navigator as NavigatorWithConnection).connection;
    return connection?.effectiveType || 'unknown';
  }
  return 'unknown';
}
