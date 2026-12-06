import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import type { VideoItem, VideoProgress } from '../constants';

export interface UseShortVideoPlayerOptions {
  stageRef: RefObject<HTMLDivElement>;
  videos: VideoItem[];
  currentIndex: number;
  skipToNext: () => void;
}

const INITIAL_PROGRESS: VideoProgress = { time: 0, duration: 0, buffered: 0 };

/**
 * 短视频播放器生命周期与控件状态：
 * - 自动播放、倍速同步、两侧预览视频静音归位、卸载清理与禁止页面滚动
 * - rAF 进度同步、进度条拖拽定位、快进快退
 * - 播放/暂停、静音、连播/循环、全屏切换
 */
export function useShortVideoPlayer({
  stageRef,
  videos,
  currentIndex,
  skipToNext,
}: UseShortVideoPlayerOptions) {
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(true);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [rate, setRate] = useState(1);
  const [progress, setProgress] = useState<VideoProgress>(INITIAL_PROGRESS);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const centerVideoRef = useRef<HTMLVideoElement | null>(null);
  const progressTrackRef = useRef<HTMLDivElement>(null);
  const seekingRef = useRef(false);
  const autoAdvanceRef = useRef(autoAdvance);

  useEffect(() => {
    autoAdvanceRef.current = autoAdvance;
  }, [autoAdvance]);

  // 禁用页面滚动：滑动切换视频时整页（含顶部分类栏）保持固定，不被手势拖动
  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, []);

  // 卸载时暂停所有视频，释放占用
  useEffect(() => {
    const stage = stageRef.current;
    return () => {
      stage?.querySelectorAll('video').forEach((el) => el.pause());
    };
  }, [stageRef]);

  const resetProgress = useCallback(() => {
    setProgress(INITIAL_PROGRESS);
  }, []);

  const pauseAndResetProgress = useCallback(() => {
    centerVideoRef.current?.pause();
    setProgress(INITIAL_PROGRESS);
  }, []);

  // 同步进度条（timeupdate 与拖动进度条时调用；播放中由 rAF 持续刷新）
  const syncProgress = useCallback(() => {
    const video = centerVideoRef.current;
    if (!video) return;
    const buffered = video.buffered.length
      ? video.buffered.end(video.buffered.length - 1)
      : 0;
    setProgress({
      time: video.currentTime,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      buffered,
    });
  }, []);

  // 切换后：按倍速自动播放新视频，并把两侧预览归位静音
  useEffect(() => {
    const video = centerVideoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    const request = video.play();
    if (request) request.catch(() => setPlaying(false));
    stageRef.current?.querySelectorAll('video').forEach((el) => {
      if (el !== video) {
        el.pause();
        el.currentTime = 0;
      }
    });
  }, [currentIndex, videos, rate, stageRef]);

  // 播放期间用 rAF 平滑刷新进度条
  useEffect(() => {
    if (!playing) return;
    let rafId = requestAnimationFrame(function tick() {
      syncProgress();
      rafId = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(rafId);
  }, [playing, syncProgress]);

  const togglePlay = useCallback(() => {
    const video = centerVideoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {
        /* 自动播放被拦截时忽略 */
      });
    } else {
      video.pause();
    }
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((prev) => !prev);
  }, []);

  const toggleAutoAdvance = useCallback(() => {
    setAutoAdvance((prev) => !prev);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await stageRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      /* 忽略全屏失败 */
    }
  }, [stageRef]);

  useEffect(() => {
    const handleChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleChange);
    };
  }, []);

  // 播完：连播开启则切下一条（无缓冲先补），关闭则循环当前
  const handleEnded = useCallback(() => {
    if (!autoAdvanceRef.current) {
      const video = centerVideoRef.current;
      if (video) {
        video.currentTime = 0;
        video.play().catch(() => {
          /* 自动播放被拦截时忽略 */
        });
      }
      return;
    }
    skipToNext();
  }, [skipToNext]);

  // 加载失败：静默跳过失效视频
  const handleVideoError = useCallback(() => {
    skipToNext();
  }, [skipToNext]);

  // 进度条拖动（pointer capture 支持按住拖拽）
  const seekToClientX = useCallback(
    (clientX: number) => {
      const track = progressTrackRef.current;
      const video = centerVideoRef.current;
      if (!track || !video || !video.duration) return;
      const rect = track.getBoundingClientRect();
      const ratio = Math.min(
        1,
        Math.max(0, (clientX - rect.left) / rect.width),
      );
      video.currentTime = ratio * video.duration;
      syncProgress();
    },
    [syncProgress],
  );

  const seekByDelta = useCallback((deltaSeconds: number) => {
    const video = centerVideoRef.current;
    if (!video) return;
    if (deltaSeconds < 0) {
      video.currentTime = Math.max(0, video.currentTime + deltaSeconds);
    } else {
      video.currentTime = Math.min(
        video.duration || 0,
        video.currentTime + deltaSeconds,
      );
    }
  }, []);

  return {
    playing,
    setPlaying,
    muted,
    toggleMute,
    autoAdvance,
    toggleAutoAdvance,
    rate,
    setRate,
    progress,
    isFullscreen,
    centerVideoRef,
    progressTrackRef,
    seekingRef,
    resetProgress,
    pauseAndResetProgress,
    syncProgress,
    togglePlay,
    toggleFullscreen,
    handleEnded,
    handleVideoError,
    seekToClientX,
    seekByDelta,
  };
}
