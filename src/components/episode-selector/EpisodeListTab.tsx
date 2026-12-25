'use client';

import { useEffect, useRef } from 'react';

import { VirtualGrid } from '@/components/VirtualGrid';

interface EpisodeListTabProps {
  active: boolean;
  categories: string[];
  displayPage: number;
  pageCount: number;
  currentPage: number;
  descending: boolean;
  pageEpisodes: number[];
  value: number;
  displayTexts: string[];
  gridColumns: 1 | 4 | 5;
  isLongTitle: boolean;
  rowHeight: 56 | 72;
  onCategoryClick: (index: number) => void;
  onToggleDescending: () => void;
  onEpisodeClick: (episodeIndex: number) => void;
}

export function EpisodeListTab({
  active,
  categories,
  displayPage,
  pageCount,
  currentPage,
  descending,
  pageEpisodes,
  value,
  displayTexts,
  gridColumns,
  isLongTitle,
  rowHeight,
  onCategoryClick,
  onToggleDescending,
  onEpisodeClick,
}: EpisodeListTabProps) {
  const categoryContainerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    buttonRefs.current.length = categories.length;
  }, [categories.length]);

  // 仅在分页标签容器自身绑定 wheel 监听，避免在 document 注册全局非被动滚轮监听阻塞整页滚动
  useEffect(() => {
    const container = categoryContainerRef.current;
    if (!active || !container) return;

    const handleCategoryWheel = (e: WheelEvent) => {
      if (container.scrollWidth <= container.clientWidth) return;
      e.preventDefault();
      container.scrollBy({
        left: e.deltaY * 2,
        behavior: 'smooth',
      });
    };

    container.addEventListener('wheel', handleCategoryWheel, {
      passive: false,
    });
    return () => {
      container.removeEventListener('wheel', handleCategoryWheel);
    };
  }, [active, pageCount]);

  // 当分页切换时，将激活的分页标签滚动到视口中间
  useEffect(() => {
    const btn = buttonRefs.current[displayPage];
    const container = categoryContainerRef.current;
    if (btn && container) {
      const containerRect = container.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      const scrollLeft = container.scrollLeft;

      const btnLeft = btnRect.left - containerRect.left + scrollLeft;
      const btnWidth = btnRect.width;
      const containerWidth = containerRect.width;

      const targetScrollLeft = btnLeft - (containerWidth - btnWidth) / 2;

      container.scrollTo({
        left: targetScrollLeft,
        behavior: 'smooth',
      });
    }
  }, [active, displayPage, pageCount]);

  return (
    <div className='flex flex-col md:min-h-0 md:flex-1'>
      {/* 分类标签 */}
      <div className='flex items-center gap-4 mb-4 border-b border-gray-300 dark:border-gray-700 -mx-6 px-6 flex-shrink-0'>
        <div className='flex-1 overflow-x-auto' ref={categoryContainerRef}>
          <div className='flex gap-2 min-w-max'>
            {categories.map((label, idx) => {
              const isActive = idx === displayPage;
              return (
                <button
                  key={label}
                  ref={(el) => {
                    buttonRefs.current[idx] = el;
                  }}
                  onClick={() => onCategoryClick(idx)}
                  className={`w-20 relative py-2 text-sm font-medium transition-colors whitespace-nowrap flex-shrink-0 text-center 
                        ${
                          isActive
                            ? 'text-green-500 dark:text-green-400'
                            : 'text-gray-700 hover:text-green-600 dark:text-gray-300 dark:hover:text-green-400'
                        }
                      `.trim()}
                >
                  {label}
                  {isActive && (
                    <div className='absolute bottom-0 left-0 right-0 h-0.5 bg-green-500 dark:bg-green-400' />
                  )}
                </button>
              );
            })}
          </div>
        </div>
        {/* 向上/向下按钮 */}
        <button
          aria-label={descending ? '正序排列' : '倒序排列'}
          className='flex-shrink-0 w-8 h-8 rounded-md flex items-center justify-center text-gray-700 hover:text-green-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:text-green-400 dark:hover:bg-white/20 transition-colors transform translate-y-[-4px]'
          onClick={onToggleDescending}
        >
          <svg
            className='w-4 h-4'
            fill='none'
            stroke='currentColor'
            viewBox='0 0 24 24'
          >
            <path
              strokeLinecap='round'
              strokeLinejoin='round'
              strokeWidth='2'
              d='M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4'
            />
          </svg>
        </button>
      </div>

      {/* 集数网格 - 虚拟化（超长标题一行一集，悬停浮出全文） */}
      <VirtualGrid
        key={currentPage}
        ariaLabel='剧集列表'
        items={pageEpisodes}
        centerIndex={pageEpisodes.indexOf(value)}
        itemHeight={rowHeight}
        gap={10}
        columns={gridColumns}
        renderItem={(episodeNumber) => {
          const isActive = episodeNumber === value;
          const display =
            displayTexts[episodeNumber - 1] ?? String(episodeNumber);
          return (
            <div
              key={episodeNumber}
              className='group relative'
              style={{ height: rowHeight }}
            >
              <button
                aria-current={isActive ? 'true' : undefined}
                onClick={() => onEpisodeClick(episodeNumber - 1)}
                style={{
                  fontSize: isLongTitle
                    ? 'clamp(12px, 4cqw, 15px)'
                    : 'clamp(12px, 11cqw - 11px, 20px)',
                }}
                className={`h-full w-full flex items-center justify-center px-1 font-bold rounded-xl transition-colors duration-200 border-2 overflow-hidden
                      ${
                        isActive
                          ? 'border-green-400 text-green-600 bg-transparent dark:text-green-400'
                          : 'border-transparent bg-gray-200/70 text-gray-700 hover:bg-gray-300/70 dark:bg-[#292c33] dark:text-gray-100 dark:hover:bg-[#333]'
                      }`.trim()}
              >
                <span
                  className={`relative z-10 max-w-full truncate ${
                    display.length > 4 ? 'group-hover:opacity-0' : ''
                  }`}
                >
                  {display}
                </span>
              </button>
              {/* 悬停浮层：在按钮内展示完整标题 */}
              {display.length > 4 && (
                <div className='pointer-events-none absolute inset-x-1 top-1/2 z-20 hidden -translate-y-1/2 items-center justify-center rounded-lg bg-gray-800/95 px-2 py-1 text-center text-xs font-normal leading-snug text-white shadow-lg group-hover:flex'>
                  {display}
                </div>
              )}
            </div>
          );
        }}
      />
    </div>
  );
}
