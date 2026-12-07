import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

export interface UseShortVideoNavigationOptions {
  stageRef: RefObject<HTMLDivElement | null>;
  goToNext: () => void;
  goToPrev: () => void;
  seekByDelta: (deltaSeconds: number) => void;
  togglePlay: () => void;
  toggleMute: () => void;
  toggleFullscreen: () => void;
}

/**
 * 短视频交互导航：鼠标滚轮、移动端上下触摸滑动、键盘快捷键与操作提示自动隐藏。
 */
export function useShortVideoNavigation({
  stageRef,
  goToNext,
  goToPrev,
  seekByDelta,
  togglePlay,
  toggleMute,
  toggleFullscreen,
}: UseShortVideoNavigationOptions) {
  const [showHint, setShowHint] = useState(true);
  const touchStartY = useRef(0);

  // 提示 3.5 秒后自动隐藏
  useEffect(() => {
    const timer = setTimeout(() => setShowHint(false), 3500);
    return () => clearTimeout(timer);
  }, []);

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < 20 && Math.abs(e.deltaX) < 20) return;
      e.preventDefault();
      if (e.deltaY > 0 || e.deltaX > 0) goToNext();
      else goToPrev();
    },
    [goToNext, goToPrev],
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.addEventListener('wheel', handleWheel, { passive: false });
    return () => stage.removeEventListener('wheel', handleWheel);
  }, [stageRef, handleWheel]);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
  }, []);

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      const diff = touchStartY.current - e.changedTouches[0].clientY;
      if (Math.abs(diff) < 48) return;
      if (diff > 0) goToNext();
      else goToPrev();
    },
    [goToNext, goToPrev],
  );

  // 键盘：↑↓ 切换、←→ 快进快退、空格暂停、M 静音、F 全屏
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement) {
        const tag = e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      }
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          goToNext();
          break;
        case 'ArrowUp':
          e.preventDefault();
          goToPrev();
          break;
        case 'ArrowLeft':
          seekByDelta(-5);
          break;
        case 'ArrowRight':
          seekByDelta(5);
          break;
        case ' ':
          e.preventDefault();
          togglePlay();
          break;
        case 'm':
        case 'M':
          toggleMute();
          break;
        case 'f':
        case 'F':
          toggleFullscreen();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    goToNext,
    goToPrev,
    seekByDelta,
    togglePlay,
    toggleMute,
    toggleFullscreen,
  ]);

  return {
    showHint,
    handleTouchStart,
    handleTouchEnd,
  };
}
