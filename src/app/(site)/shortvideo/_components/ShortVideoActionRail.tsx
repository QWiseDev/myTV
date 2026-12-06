import { Maximize, Minimize, RefreshCw, Volume2, VolumeX } from 'lucide-react';

export interface ShortVideoActionRailProps {
  isFullscreen: boolean;
  muted: boolean;
  onSkipToNext: () => void;
  onToggleFullscreen: () => void;
  onToggleMute: () => void;
}

/**
 * 短视频右侧悬浮操作栏：换一个、全屏切换、静音切换。
 */
export function ShortVideoActionRail({
  isFullscreen,
  muted,
  onSkipToNext,
  onToggleFullscreen,
  onToggleMute,
}: ShortVideoActionRailProps) {
  const railBottomClass = isFullscreen
    ? 'bottom-28'
    : 'bottom-[calc(12rem+env(safe-area-inset-bottom))] md:bottom-28';

  return (
    <div
      className={`absolute right-2.5 z-10 flex flex-col items-center gap-5 md:right-5 ${railBottomClass}`}
    >
      <button
        onClick={onSkipToNext}
        className='flex flex-col items-center gap-1 text-white/80 transition-colors hover:text-white'
        title='换一个（↓）'
      >
        <RefreshCw className='h-[22px] w-[22px]' />
        <span className='text-[11px]'>换一个</span>
      </button>
      <button
        onClick={onToggleFullscreen}
        className='flex flex-col items-center gap-1 text-white/80 transition-colors hover:text-white'
        title={isFullscreen ? '退出全屏（F）' : '全屏（F）'}
      >
        {isFullscreen ? (
          <Minimize className='h-[22px] w-[22px]' />
        ) : (
          <Maximize className='h-[22px] w-[22px]' />
        )}
        <span className='text-[11px]'>
          {isFullscreen ? '退出全屏' : '全屏'}
        </span>
      </button>
      <button
        onClick={onToggleMute}
        className='flex flex-col items-center gap-1 text-white/80 transition-colors hover:text-white'
        title={muted ? '开启声音（M）' : '静音（M）'}
      >
        {muted ? (
          <VolumeX className='h-[22px] w-[22px]' />
        ) : (
          <Volume2 className='h-[22px] w-[22px]' />
        )}
        <span className='text-[11px]'>静音</span>
      </button>
    </div>
  );
}
