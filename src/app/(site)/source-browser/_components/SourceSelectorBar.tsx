'use client';

import { Search, Server } from 'lucide-react';

import { SourceBrowserContentSkeleton } from './SourceBrowserSkeleton';
import type { Source } from '../types';

interface SourceSelectorBarProps {
  isAdultModule: boolean;
  sources: Source[];
  filteredSources: Source[];
  loadingSources: boolean;
  sourceError: string | null;
  activeSourceKey: string;
  hasActiveSource: boolean;
  sourceFilter: string;
  onSourceFilterChange: (value: string) => void;
  onSelectSource: (source: Source, index: number) => void;
}

export function SourceSelectorBar({
  isAdultModule,
  sources,
  filteredSources,
  loadingSources,
  sourceError,
  activeSourceKey,
  hasActiveSource,
  sourceFilter,
  onSourceFilterChange,
  onSelectSource,
}: SourceSelectorBarProps) {
  if (isAdultModule) {
    // 黄果模块单源，隐藏选择条；首屏加载态直接展示骨架避免白屏
    if (hasActiveSource) return null;
    return (
      <section className='space-y-4'>
        {loadingSources ? (
          <SourceBrowserContentSkeleton />
        ) : sourceError ? (
          <div className='px-4 py-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-600 dark:text-red-400'>
            {sourceError}
          </div>
        ) : (
          <div className='text-center py-12'>
            <div className='w-14 h-14 mx-auto mb-3 rounded-full bg-[#e5e8ee] dark:bg-[#292c33] flex items-center justify-center'>
              <Server className='w-6 h-6 text-[#868c96]' />
            </div>
            <p className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
              暂无可用来源
            </p>
          </div>
        )}
      </section>
    );
  }

  return (
    <section>
      <div className='flex items-center justify-between gap-3 mb-2.5'>
        <div className='flex items-center gap-2 text-sm font-semibold text-[#111214] dark:text-[#f5f7fc]'>
          <Server className='w-4 h-4 text-[#009940] dark:text-[#00d157]' />
          选择来源站
          {!loadingSources && sources.length > 0 && (
            <span className='text-xs px-2 py-0.5 rounded-full bg-[#00b84d]/10 dark:bg-[#00b84d]/15 text-[#009940] dark:text-[#00d157] font-medium'>
              {sources.length}
            </span>
          )}
        </div>
        {!loadingSources && sources.length > 10 && (
          <div className='relative w-44 sm:w-56 shrink-0'>
            <input
              type='text'
              value={sourceFilter}
              onChange={(e) => onSourceFilterChange(e.target.value)}
              placeholder='筛选来源站...'
              className='w-full pl-8 pr-3 py-1.5 text-sm rounded-lg border border-[#e5e8ee] dark:border-[#3a3d44] bg-white dark:bg-[#292c33] text-[#111214] dark:text-[#f5f7fc] placeholder:text-[#868c96] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 outline-none transition-colors'
            />
            <Search className='absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#868c96] pointer-events-none' />
          </div>
        )}
      </div>

      {loadingSources ? (
        <div className='flex items-center gap-2 text-sm text-[#5c626c] dark:text-[#9aa0ab] py-3'>
          <div className='w-4 h-4 border-2 border-[#00b84d] border-t-transparent rounded-full animate-spin'></div>
          加载中...
        </div>
      ) : sourceError ? (
        <div className='px-4 py-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-600 dark:text-red-400'>
          {sourceError}
        </div>
      ) : sources.length === 0 ? (
        <div className='text-center py-8'>
          <div className='w-14 h-14 mx-auto mb-3 rounded-full bg-[#e5e8ee] dark:bg-[#292c33] flex items-center justify-center'>
            <Server className='w-6 h-6 text-[#868c96]' />
          </div>
          <p className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
            暂无可用来源
          </p>
        </div>
      ) : (
        <div className='relative'>
          <div className='flex flex-wrap gap-2 pb-1.5'>
            {filteredSources.map((s, index) => (
              <button
                key={s.key}
                onClick={() => onSelectSource(s, index)}
                className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1 text-sm transition-colors ${
                  activeSourceKey === s.key
                    ? 'bg-[#009940]/10 text-[#009940] dark:bg-[#00d157]/10 dark:text-[#00d157]'
                    : 'text-[#5c626c] hover:text-[#111214] dark:text-white/60 dark:hover:text-white'
                }`}
              >
                {s.name}
              </button>
            ))}
            {filteredSources.length === 0 && sourceFilter && (
              <div className='text-sm text-[#5c626c] dark:text-[#9aa0ab] py-1.5 px-1'>
                未找到匹配 &quot;{sourceFilter}&quot; 的来源
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
