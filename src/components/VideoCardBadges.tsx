'use client';

import { Calendar, Clapperboard, Star } from 'lucide-react';
import { memo } from 'react';

import { isSeriesCompleted } from '@/lib/utils';
import { noSelectStyle, preventContextMenu } from '@/lib/video-card-utils';

interface BaseBadgeProps {
  className?: string;
}

/**
 * 集数徽章 - 显示当前/总集数
 */
interface EpisodeBadgeProps extends BaseBadgeProps {
  episodes: number;
  currentEpisode?: number;
}

export const EpisodeBadge = memo(function EpisodeBadge({
  episodes,
  currentEpisode,
}: EpisodeBadgeProps) {
  if (!episodes || episodes <= 1) return null;

  return (
    <div
      className='pointer-events-none absolute top-2 left-2 z-30 rounded-full bg-[#111214]/88 px-3 py-1.5 text-xs font-bold text-[#ffffff] shadow-sm ring-1 ring-white/25 backdrop-blur-md transition-all duration-300 ease-out group-hover:scale-105 dark:bg-[#f5f7fc]/90 dark:text-[#111214]'
      style={noSelectStyle}
      onContextMenu={preventContextMenu}
    >
      <span className='flex items-center gap-1'>
        <Clapperboard size={11} />
        {currentEpisode ? `${currentEpisode}/${episodes}` : `${episodes}集`}
      </span>
    </div>
  );
});

/**
 * 年份徽章
 */
interface YearBadgeProps extends BaseBadgeProps {
  year: string;
  hasEpisodeBadge?: boolean;
}

export const YearBadge = memo(function YearBadge({
  year,
  hasEpisodeBadge = false,
}: YearBadgeProps) {
  if (!year || year === 'unknown' || year.trim() === '') return null;

  return (
    <div
      className={`absolute left-2 rounded-full bg-[#00b84d]/92 px-3 py-1.5 text-xs font-bold text-white shadow-sm ring-1 ring-white/25 backdrop-blur-md transition-all duration-300 ease-out group-hover:scale-105 dark:bg-[#00d157]/92 dark:text-[#111214] ${
        hasEpisodeBadge ? 'top-[48px]' : 'top-2'
      }`}
      style={noSelectStyle}
      onContextMenu={preventContextMenu}
    >
      <span className='flex items-center gap-1'>
        <Calendar size={11} />
        {year}
      </span>
    </div>
  );
});

/**
 * 已完结徽章
 */
interface CompletedBadgeProps extends BaseBadgeProps {
  remarks?: string;
}

export const CompletedBadge = memo(function CompletedBadge({
  remarks,
}: CompletedBadgeProps) {
  if (!remarks || !isSeriesCompleted(remarks)) return null;

  return (
    <div
      className='absolute bottom-2 left-2 rounded-full bg-[#5c626c]/92 px-3 py-1.5 text-xs font-bold text-white shadow-sm ring-1 ring-white/25 backdrop-blur-md transition-all duration-300 ease-out group-hover:scale-105 dark:bg-[#d5d9e0]/92 dark:text-[#111214]'
      style={noSelectStyle}
      onContextMenu={preventContextMenu}
    >
      <span className='flex items-center gap-1'>
        <span className='text-[10px]'>✓</span>
        已完结
      </span>
    </div>
  );
});

/**
 * 评分徽章
 */
interface RatingBadgeProps extends BaseBadgeProps {
  rate: string;
}

export const RatingBadge = memo(function RatingBadge({
  rate,
}: RatingBadgeProps) {
  if (!rate) return null;

  return (
    <span className='pointer-events-none absolute top-2 right-2 z-10 inline-flex items-center gap-1 rounded-md bg-green-400 px-1.5 py-0.5 text-xs font-bold tabular-nums text-gray-950 shadow-sm'>
      <Star aria-hidden='true' size={12} className='fill-current' />
      <span className='sr-only'>评分 </span>
      {rate}
    </span>
  );
});
