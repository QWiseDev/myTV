'use client';

import { useEffect, useRef } from 'react';

import { CategoryTabBar } from './_components/CategoryTabBar';
import { ShortVideoActionRail } from './_components/ShortVideoActionRail';
import { ShortVideoControlBar } from './_components/ShortVideoControlBar';
import { ShortVideoStage } from './_components/ShortVideoStage';
import { useShortVideoFeed } from './hooks/useShortVideoFeed';
import { useShortVideoNavigation } from './hooks/useShortVideoNavigation';
import { useShortVideoPlayer } from './hooks/useShortVideoPlayer';

/**
 * 短视频页（参考爱奇艺短视频频道）：
 * 剧场模式布局 + 顶部栏目 Tab + 居中竖屏视频（两侧模糊预览可点击切换）
 * + 右侧操作栏 + 底部爱奇艺式控制条（进度条/连播/倍速/音量/全屏）。
 */
export default function ShortVideoPage() {
  const stageRef = useRef<HTMLDivElement>(null);
  const playerActionsRef = useRef<{
    pauseAndResetProgress?: () => void;
    resetProgress?: () => void;
  }>({});

  const {
    videos,
    currentIndex,
    selectedCategory,
    setSelectedCategory,
    currentVideo,
    prevVideo,
    nextVideo,
    loadingFirst,
    error,
    goToNext,
    goToPrev,
    skipToNext,
    retryFetch,
  } = useShortVideoFeed({
    onBeforeNavigate: () => playerActionsRef.current.pauseAndResetProgress?.(),
    onCategoryReset: () => playerActionsRef.current.resetProgress?.(),
  });

  const {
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
  } = useShortVideoPlayer({
    stageRef,
    videos,
    currentIndex,
    skipToNext,
  });

  useEffect(() => {
    playerActionsRef.current = { pauseAndResetProgress, resetProgress };
  }, [pauseAndResetProgress, resetProgress]);

  const { showHint, handleTouchStart, handleTouchEnd } =
    useShortVideoNavigation({
      stageRef,
      goToNext,
      goToPrev,
      seekByDelta,
      togglePlay,
      toggleMute,
      toggleFullscreen,
    });

  return (
    <div className='flex h-[calc(100dvh-env(safe-area-inset-top))] flex-col bg-[#0d0e12] text-white md:h-full'>
      <CategoryTabBar
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
      />

      {/* 舞台：全屏根节点（含控制条），两侧为前后视频的模糊预览 */}
      <div
        ref={stageRef}
        className='relative min-h-0 flex-1 touch-none overflow-hidden bg-black'
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <ShortVideoStage
          currentVideo={currentVideo}
          prevVideo={prevVideo}
          nextVideo={nextVideo}
          centerVideoRef={centerVideoRef}
          playing={playing}
          muted={muted}
          isFullscreen={isFullscreen}
          loadingFirst={loadingFirst}
          error={error}
          onGoToPrev={goToPrev}
          onGoToNext={goToNext}
          onTogglePlay={togglePlay}
          onPlayStateChange={setPlaying}
          onSyncProgress={syncProgress}
          onEnded={handleEnded}
          onVideoError={handleVideoError}
          onRetry={retryFetch}
        />

        {currentVideo && (
          <ShortVideoActionRail
            isFullscreen={isFullscreen}
            muted={muted}
            onSkipToNext={skipToNext}
            onToggleFullscreen={toggleFullscreen}
            onToggleMute={toggleMute}
          />
        )}

        {/* 操作提示（自动隐藏） */}
        <div
          className={`absolute right-4 top-3 z-10 hidden transition-opacity duration-500 md:block ${
            showHint && !error ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className='rounded-lg bg-black/50 px-3 py-2 text-xs text-white/60 backdrop-blur'>
            滚轮或 ↑↓ 切换 · 空格暂停/播放 · F 全屏
          </div>
        </div>

        <ShortVideoControlBar
          playing={playing}
          muted={muted}
          autoAdvance={autoAdvance}
          rate={rate}
          isFullscreen={isFullscreen}
          progress={progress}
          progressTrackRef={progressTrackRef}
          seekingRef={seekingRef}
          onSeekToClientX={seekToClientX}
          onTogglePlay={togglePlay}
          onToggleAutoAdvance={toggleAutoAdvance}
          onRateChange={setRate}
          onToggleMute={toggleMute}
          onToggleFullscreen={toggleFullscreen}
        />

        {/* 移动端滑动提示 */}
        <div
          className={`absolute inset-x-0 top-4 z-10 flex justify-center transition-opacity duration-500 md:hidden ${
            showHint && !error ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className='rounded-full bg-black/50 px-4 py-2 text-xs text-white/70 backdrop-blur'>
            上下滑动切换视频
          </div>
        </div>
      </div>

      <style jsx global>{`
        html,
        body {
          overscroll-behavior: none;
        }
        .scrollbar-hide {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
        .scrollbar-hide::-webkit-scrollbar {
          display: none;
        }
        @keyframes svFade {
          from {
            opacity: 0.35;
          }
          to {
            opacity: 1;
          }
        }
        .sv-center {
          animation: svFade 0.28s ease;
        }
      `}</style>
    </div>
  );
}
