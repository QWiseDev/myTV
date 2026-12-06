import type { MutableRefObject } from 'react';

import type { VideoItem } from '../constants';

export interface ShortVideoStageProps {
  currentVideo: VideoItem | undefined;
  prevVideo: VideoItem | undefined;
  nextVideo: VideoItem | undefined;
  centerVideoRef: MutableRefObject<HTMLVideoElement | null>;
  playing: boolean;
  muted: boolean;
  isFullscreen: boolean;
  loadingFirst: boolean;
  error: string | null;
  onGoToPrev: () => void;
  onGoToNext: () => void;
  onTogglePlay: () => void;
  onPlayStateChange: (playing: boolean) => void;
  onSyncProgress: () => void;
  onEnded: () => void;
  onVideoError: () => void;
  onRetry: () => void;
}

/**
 * 短视频主舞台内容：左右桌面模糊预览、中央竖屏视频、首次加载与错误重试卡片。
 */
export function ShortVideoStage({
  currentVideo,
  prevVideo,
  nextVideo,
  centerVideoRef,
  playing,
  muted,
  isFullscreen,
  loadingFirst,
  error,
  onGoToPrev,
  onGoToNext,
  onTogglePlay,
  onPlayStateChange,
  onSyncProgress,
  onEnded,
  onVideoError,
  onRetry,
}: ShortVideoStageProps) {
  return (
    <>
      {/* 左右模糊预览（桌面端），点击切换 */}
      {prevVideo && (
        <div
          className='group absolute inset-y-0 left-0 z-0 hidden w-[30%] cursor-pointer overflow-hidden md:block'
          onClick={onGoToPrev}
          title='上一个（↑）'
        >
          <video
            src={prevVideo.url}
            muted
            playsInline
            preload='auto'
            className='pointer-events-none h-full w-full scale-110 object-cover brightness-[.4] blur-2xl'
          />
        </div>
      )}
      {nextVideo && (
        <div
          className='absolute inset-y-0 right-0 z-0 hidden w-[30%] cursor-pointer overflow-hidden md:block'
          onClick={onGoToNext}
          title='下一个（↓）'
        >
          <video
            src={nextVideo.url}
            muted
            playsInline
            preload='auto'
            className='pointer-events-none h-full w-full scale-110 object-cover brightness-[.4] blur-2xl'
          />
        </div>
      )}

      {/* 中央视频：移动端在「tab 栏～底部控制条」的可见区域内居中；播放中控制条收起后进一步下探扩大播放面积 */}
      <div
        className={`pointer-events-none absolute inset-0 z-[1] flex items-center justify-center ${
          isFullscreen
            ? ''
            : playing
              ? 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0'
              : 'pb-[calc(9rem+env(safe-area-inset-bottom))] md:pb-0'
        }`}
      >
        {currentVideo && (
          <video
            key={currentVideo.id}
            ref={(el) => {
              centerVideoRef.current = el;
            }}
            src={currentVideo.url}
            className='sv-center pointer-events-auto h-full w-auto max-w-full cursor-pointer object-contain md:max-w-[56%]'
            playsInline
            muted={muted}
            autoPlay
            controls={false}
            onClick={onTogglePlay}
            onPlay={() => onPlayStateChange(true)}
            onPause={() => onPlayStateChange(false)}
            onTimeUpdate={onSyncProgress}
            onLoadedMetadata={onSyncProgress}
            onEnded={onEnded}
            onError={onVideoError}
            preload='auto'
          />
        )}

        {/* 首次加载 */}
        {loadingFirst && !currentVideo && !error && (
          <div className='absolute inset-0 flex flex-col items-center justify-center gap-4'>
            <span className='h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-[#57e07a]' />
            <p className='text-sm text-white/60'>正在加载短视频...</p>
          </div>
        )}

        {/* 错误卡片 */}
        {error && (
          <div className='pointer-events-auto absolute inset-0 z-20 flex items-center justify-center bg-black/70 px-6'>
            <div className='w-full max-w-sm space-y-4 rounded-2xl border border-white/15 bg-[#1c1e24]/90 p-6 text-center'>
              <p className='text-sm leading-relaxed text-white/90'>{error}</p>
              <button
                onClick={onRetry}
                className='w-full rounded-lg bg-[#2bbf5e] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#25a852]'
              >
                重试
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
