'use client';

import { Film, Play } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { processImageUrl } from '@/lib/utils';

import type { SiteSearchVideoCard } from './chatTraceUtils';

export function SiteVideoMiniCard({
  video,
  onNavigate,
}: {
  video: SiteSearchVideoCard;
  onNavigate?: () => void;
}) {
  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null);
  const posterUrl =
    video.poster && failedPosterUrl !== video.poster
      ? processImageUrl(video.poster)
      : '';

  const metaParts: string[] = [];
  if (video.year) metaParts.push(video.year);
  if (video.category) {
    metaParts.push(video.category.split(/[,，/\s]+/)[0]);
  }
  if (video.remarks) {
    metaParts.push(video.remarks);
  } else if (video.episodesCount && video.episodesCount > 1) {
    metaParts.push(`共${video.episodesCount}集`);
  }

  return (
    <Link
      href={video.playPath}
      prefetch={false}
      onClick={onNavigate}
      className='group flex items-stretch gap-2.5 rounded-lg border border-gray-200/80 bg-white p-2 transition-all hover:border-[#00b84d]/60 hover:shadow-sm dark:border-[#2e323b] dark:bg-[#111214] dark:hover:border-[#57e07a]/50'
    >
      {/* 左侧 2:3 海报缩略图 */}
      <div className='relative h-[66px] w-[46px] shrink-0 overflow-hidden rounded-md bg-gray-200/80 dark:bg-[#23262d]'>
        {posterUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={posterUrl}
            alt={video.title}
            loading='lazy'
            referrerPolicy='no-referrer'
            onError={() => setFailedPosterUrl(video.poster ?? null)}
            className='h-full w-full object-cover transition-transform duration-300 group-hover:scale-105'
          />
        ) : (
          <div className='flex h-full w-full items-center justify-center text-gray-400 dark:text-gray-500'>
            <Film className='h-4 w-4' />
          </div>
        )}
        <span className='absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all group-hover:bg-black/35 group-hover:opacity-100'>
          <span className='flex h-6 w-6 items-center justify-center rounded-full bg-[#00b84d] text-white shadow'>
            <Play className='h-3 w-3 translate-x-[0.5px] fill-current' />
          </span>
        </span>
      </div>

      {/* 右侧影片信息 */}
      <div className='flex min-w-0 flex-1 flex-col justify-between py-0.5'>
        <div className='flex items-start justify-between gap-1.5'>
          <div className='flex min-w-0 items-center gap-1.5'>
            <span className='truncate text-xs font-semibold text-gray-900 transition-colors group-hover:text-[#009940] dark:text-gray-100 dark:group-hover:text-[#57e07a]'>
              {video.title}
            </span>
            {video.rating && (
              <span className='shrink-0 rounded bg-amber-500/15 px-1 py-0.2 text-[10px] font-semibold text-amber-600 dark:text-amber-400'>
                {video.rating}
              </span>
            )}
          </div>
          <span className='inline-flex shrink-0 items-center gap-0.5 rounded bg-[#00b84d]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#009940] transition-colors group-hover:bg-[#00b84d] group-hover:text-white dark:bg-[#00b84d]/15 dark:text-[#57e07a] dark:group-hover:bg-[#00d157] dark:group-hover:text-[#111214]'>
            <Play className='h-2.5 w-2.5 fill-current' />
            播放
          </span>
        </div>

        {metaParts.length > 0 && (
          <p className='truncate text-[10px] text-gray-500 dark:text-gray-400'>
            {metaParts.join(' · ')}
          </p>
        )}

        {video.actors ? (
          <p className='truncate text-[10px] text-gray-500 dark:text-gray-400'>
            主演：{video.actors}
          </p>
        ) : video.desc ? (
          <p className='truncate text-[10px] text-gray-500 dark:text-gray-400'>
            {video.desc}
          </p>
        ) : video.sourceName ? (
          <p className='truncate text-[10px] text-gray-400 dark:text-gray-500'>
            来源：{video.sourceName}
          </p>
        ) : null}
      </div>
    </Link>
  );
}
