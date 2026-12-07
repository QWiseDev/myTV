import {
  Maximize,
  Minimize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { type MutableRefObject, type RefObject, useState } from 'react';

import { formatTime, RATE_OPTIONS, type VideoProgress } from '../constants';

export interface ShortVideoControlBarProps {
  playing: boolean;
  muted: boolean;
  autoAdvance: boolean;
  rate: number;
  isFullscreen: boolean;
  progress: VideoProgress;
  progressTrackRef: RefObject<HTMLDivElement | null>;
  seekingRef: MutableRefObject<boolean>;
  onSeekToClientX: (clientX: number) => void;
  onTogglePlay: () => void;
  onToggleAutoAdvance: () => void;
  onRateChange: (rate: number) => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
}

/**
 * 短视频底部控制条（爱奇艺式）：
 * 播放中仅保留最底部常驻进度条以扩大播放面积，暂停时展开播放/时间/连播/倍速/静音/全屏控件。
 */
export function ShortVideoControlBar({
  playing,
  muted,
  autoAdvance,
  rate,
  isFullscreen,
  progress,
  progressTrackRef,
  seekingRef,
  onSeekToClientX,
  onTogglePlay,
  onToggleAutoAdvance,
  onRateChange,
  onToggleMute,
  onToggleFullscreen,
}: ShortVideoControlBarProps) {
  const [rateMenuOpen, setRateMenuOpen] = useState(false);

  const timePercent = progress.duration
    ? (progress.time / progress.duration) * 100
    : 0;
  const bufferedPercent = progress.duration
    ? Math.min(100, (progress.buffered / progress.duration) * 100)
    : 0;

  const barBottomClass = isFullscreen
    ? 'bottom-0'
    : 'bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0';

  return (
    <div className={`absolute inset-x-0 z-10 ${barBottomClass}`}>
      {/* 进度条（常驻） */}
      <div
        className={`px-3 md:px-4 ${
          playing
            ? 'py-1'
            : 'bg-gradient-to-t from-black/85 via-black/55 to-transparent pt-6'
        }`}
      >
        <div
          ref={progressTrackRef}
          className='group relative flex h-4 cursor-pointer items-center'
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            seekingRef.current = true;
            onSeekToClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (seekingRef.current) onSeekToClientX(e.clientX);
          }}
          onPointerUp={() => {
            seekingRef.current = false;
          }}
          onPointerCancel={() => {
            seekingRef.current = false;
          }}
        >
          <div className='relative h-[3px] w-full rounded-full bg-white/20 transition-all duration-150 group-hover:h-[5px]'>
            <div
              className='absolute inset-y-0 left-0 rounded-full bg-white/35'
              style={{ width: `${bufferedPercent}%` }}
            />
            <div
              className='absolute inset-y-0 left-0 rounded-full bg-[#57e07a]'
              style={{ width: `${timePercent}%` }}
            />
            <div
              className='absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#57e07a] opacity-0 shadow transition-opacity group-hover:opacity-100'
              style={{ left: `${timePercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* 控件行：暂停时才显示 */}
      {!playing && (
        <div className='flex h-11 items-center gap-3 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-3 pb-1.5 md:h-12 md:gap-4 md:px-4'>
          <button
            onClick={onTogglePlay}
            className='text-white transition-colors hover:text-white/80'
            title={playing ? '暂停（空格）' : '播放（空格）'}
          >
            {playing ? (
              <Pause className='h-5 w-5 fill-white' />
            ) : (
              <Play className='h-5 w-5 fill-white' />
            )}
          </button>
          <span className='text-xs tabular-nums text-white/80'>
            {formatTime(progress.time)} / {formatTime(progress.duration)}
          </span>
          <div className='flex-1' />

          {/* 连播开关 */}
          <button
            onClick={onToggleAutoAdvance}
            className='flex items-center gap-1.5 text-xs text-white/80 transition-colors hover:text-white'
            title='播完自动下一个'
          >
            <span
              className={`relative h-4 w-7 rounded-full transition-colors ${
                autoAdvance ? 'bg-[#2bbf5e]' : 'bg-white/25'
              }`}
            >
              <span
                className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${
                  autoAdvance ? 'left-3.5' : 'left-0.5'
                }`}
              />
            </span>
            连播
          </button>

          {/* 倍速 */}
          <div className='relative'>
            <button
              onClick={() => setRateMenuOpen((prev) => !prev)}
              className='text-xs text-white/80 transition-colors hover:text-white'
              title='倍速'
            >
              {rate === 1 ? '倍速' : `${rate}x`}
            </button>
            {rateMenuOpen && (
              <>
                <div
                  className='fixed inset-0 z-10'
                  onClick={() => setRateMenuOpen(false)}
                />
                <div className='absolute bottom-7 right-0 z-20 flex flex-col rounded-lg bg-[#1c1e24]/95 py-1.5 shadow-xl backdrop-blur'>
                  {RATE_OPTIONS.map((option) => (
                    <button
                      key={option}
                      onClick={() => {
                        onRateChange(option);
                        setRateMenuOpen(false);
                      }}
                      className={`px-4 py-1.5 text-xs transition-colors ${
                        option === rate
                          ? 'text-[#57e07a]'
                          : 'text-white/80 hover:text-white'
                      }`}
                    >
                      {option === 1 ? '1.0x' : `${option}x`}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* 静音 */}
          <button
            onClick={onToggleMute}
            className='text-white transition-colors hover:text-white/80'
            title={muted ? '开启声音（M）' : '静音（M）'}
          >
            {muted ? (
              <VolumeX className='h-5 w-5' />
            ) : (
              <Volume2 className='h-5 w-5' />
            )}
          </button>

          {/* 全屏 */}
          <button
            onClick={onToggleFullscreen}
            className='text-white transition-colors hover:text-white/80'
            title={isFullscreen ? '退出全屏（F）' : '全屏（F）'}
          >
            {isFullscreen ? (
              <Minimize className='h-5 w-5' />
            ) : (
              <Maximize className='h-5 w-5' />
            )}
          </button>
        </div>
      )}
    </div>
  );
}
