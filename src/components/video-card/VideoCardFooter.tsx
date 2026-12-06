'use client';

import { Radio } from 'lucide-react';

import { noSelectStyle, preventContextMenu } from '@/lib/video-card-utils';

interface VideoCardFooterProps {
  title: string;
  subtitleParts: string[];
  sourceName?: string;
  showSourceName: boolean;
  showProgress: boolean;
  progress?: number;
  isLiveCard: boolean;
}

export function VideoCardFooter({
  title,
  subtitleParts,
  sourceName,
  showSourceName,
  showProgress,
  progress,
  isLiveCard,
}: VideoCardFooterProps) {
  return (
    <>
      {showProgress && progress !== undefined && (
        <div
          className='mt-1 h-1 w-full bg-[#e5e8ee] rounded-full overflow-hidden dark:bg-[#3a3d44]'
          style={noSelectStyle}
          onContextMenu={preventContextMenu}
        >
          <div
            className='h-full bg-[#00b84d] transition-all duration-500 ease-out dark:bg-[#00d157]'
            style={{ ...noSelectStyle, width: `${progress}%` }}
            onContextMenu={preventContextMenu}
          />
        </div>
      )}

      <div
        className='mt-1.5 text-left'
        style={noSelectStyle}
        onContextMenu={preventContextMenu}
      >
        <div className='relative px-1' style={noSelectStyle}>
          <div className='absolute inset-0 bg-gradient-to-r from-transparent via-[#e6f9ef]/0 to-transparent group-hover:via-[#e6f9ef]/45 dark:via-[#172e25]/0 dark:group-hover:via-[#172e25]/45 transition-all duration-300 rounded-md' />

          <span
            title={title}
            className='block text-sm font-semibold sm:text-[15px] xl:text-[18px] xl:font-medium line-clamp-2 text-[#111214] dark:text-[#f5f7fc] transition-all duration-300 ease-in-out group-hover:text-[#009940] dark:group-hover:text-[#57e07a] relative z-10'
            style={{
              ...noSelectStyle,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              lineHeight: '1.4',
            }}
            onContextMenu={preventContextMenu}
          >
            {title}
          </span>
        </div>

        {subtitleParts.length > 0 && (
          <div
            className='mt-1 px-1 text-xs text-[#5c626c] dark:text-[#9aa0ab] line-clamp-1'
            style={noSelectStyle}
            onContextMenu={preventContextMenu}
          >
            {subtitleParts.join(' · ')}
          </div>
        )}

        {showSourceName && sourceName && (
          <div
            className='flex items-center justify-start mt-2'
            style={noSelectStyle}
            onContextMenu={preventContextMenu}
          >
            <span
              className='relative inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-full border border-[#d5d9e0] dark:border-[#464646] text-[#5c626c] dark:text-[#9aa0ab] transition-all duration-300 ease-out overflow-hidden group-hover:border-[#00b84d]/80 group-hover:text-[#009940] dark:group-hover:text-[#57e07a] group-hover:shadow-sm group-hover:scale-105'
              style={noSelectStyle}
              onContextMenu={preventContextMenu}
            >
              <span className='absolute inset-0 bg-gradient-to-r from-transparent via-[#e6f9ef]/0 to-transparent group-hover:via-[#e6f9ef]/60 dark:via-[#172e25]/0 dark:group-hover:via-[#172e25]/50 transition-all duration-300' />
              <span className='relative w-1.5 h-1.5 rounded-full bg-[#868c96] dark:bg-[#6e6e6e] group-hover:bg-[#00b84d] dark:group-hover:bg-[#00d157] transition-all duration-300' />

              {isLiveCard && (
                <Radio
                  size={12}
                  className='relative inline-block transition-all duration-300 group-hover:text-[#00b84d] dark:group-hover:text-[#00d157]'
                />
              )}

              <span className='relative font-semibold'>{sourceName}</span>
              <span className='relative w-1.5 h-1.5 rounded-full bg-[#868c96] dark:bg-[#6e6e6e] group-hover:bg-[#00b84d] dark:group-hover:bg-[#00d157] transition-all duration-300' />
            </span>
          </div>
        )}
      </div>
    </>
  );
}
