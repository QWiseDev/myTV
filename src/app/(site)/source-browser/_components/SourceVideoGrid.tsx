'use client';

import { Tv } from 'lucide-react';
import type { MutableRefObject } from 'react';

import { SourcePoster } from './SourcePoster';
import type { Item } from '../types';

interface SourceVideoGridProps {
  items: Item[];
  filteredAndSorted: Item[];
  loadingItems: boolean;
  loadingMore: boolean;
  itemsError: string | null;
  hasMore: boolean;
  loadMoreRef: MutableRefObject<HTMLDivElement | null>;
  onItemClick: (item: Item, index: number) => void;
}

export function SourceVideoGrid({
  items,
  filteredAndSorted,
  loadingItems,
  loadingMore,
  itemsError,
  hasMore,
  loadMoreRef,
  onItemClick,
}: SourceVideoGridProps) {
  return (
    <section>
      {loadingItems ? (
        <div className='grid gap-x-3 gap-y-5 grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'>
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i}>
              <div className='aspect-[2/3] rounded-lg bg-[#e5e8ee] dark:bg-[#292c33] animate-pulse' />
              <div className='mt-2 h-3.5 rounded bg-[#e5e8ee] dark:bg-[#292c33] animate-pulse' />
            </div>
          ))}
        </div>
      ) : itemsError ? (
        <div className='px-4 py-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-600 dark:text-red-400'>
          {itemsError}
        </div>
      ) : items.length === 0 ? (
        <div className='text-center py-12'>
          <div className='w-16 h-16 mx-auto mb-3 rounded-full bg-[#e5e8ee] dark:bg-[#292c33] flex items-center justify-center'>
            <Tv className='w-7 h-7 text-[#868c96]' />
          </div>
          <p className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>暂无内容</p>
        </div>
      ) : (
        <>
          <div className='grid gap-x-3 gap-y-5 grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'>
            {filteredAndSorted.map((item, index) => (
              <div
                key={item.id}
                className='group cursor-pointer'
                onClick={() => onItemClick(item, index)}
                role='button'
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onItemClick(item, index);
                  }
                }}
              >
                <div className='relative aspect-[2/3] rounded-lg overflow-hidden bg-[#e5e8ee] dark:bg-[#292c33] transition-transform duration-300 group-hover:scale-[1.02]'>
                  <SourcePoster
                    src={item.poster}
                    alt={item.title}
                    emptyLabel='无封面'
                  />
                  {/* 左下：类型角标（爱奇艺片库式） */}
                  {item.type_name && (
                    <span className='absolute bottom-1.5 left-1.5 max-w-[55%] truncate rounded-[4px] bg-black/60 px-1.5 py-0.5 text-xs text-white/90 backdrop-blur-sm'>
                      {item.type_name}
                    </span>
                  )}
                  {/* 右下：备注角标（集数/更新状态） */}
                  {item.remarks && (
                    <span className='absolute bottom-1.5 right-1.5 max-w-[60%] truncate rounded-[4px] bg-black/60 px-1.5 py-0.5 text-xs text-white/90 backdrop-blur-sm'>
                      {item.remarks}
                    </span>
                  )}
                </div>
                <p className='mt-1.5 line-clamp-1 text-sm font-medium text-[#111214] transition-colors group-hover:text-[#009940] dark:text-[#f5f7fc] dark:group-hover:text-[#57e07a]'>
                  {item.title}
                </p>
                {/* 标题下 tag 行：年份中性胶囊（固定行高保证网格对齐） */}
                <div className='mt-1 flex h-[22px] items-center gap-1.5 overflow-hidden'>
                  {item.year && (
                    <span className='rounded-[4px] bg-[#eef0f4] px-1.5 py-0.5 text-xs leading-none text-[#5c626c] dark:bg-white/10 dark:text-white/60'>
                      {item.year}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
          {/* 无限滚动哨兵 */}
          <div
            ref={loadMoreRef}
            className='mt-6 flex items-center justify-center py-3'
          >
            {loadingMore ? (
              <div className='w-5 h-5 border-2 border-[#00b84d] border-t-transparent rounded-full animate-spin'></div>
            ) : hasMore ? (
              <div className='text-xs text-[#868c96]'>下拉加载更多</div>
            ) : (
              <div className='text-xs text-[#868c96]'>没有更多了</div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
