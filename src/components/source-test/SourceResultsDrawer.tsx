'use client';

import { createPortal } from 'react-dom';

import type { SearchResult } from '@/lib/types';

import { MagnifyingGlassIcon, XMarkIcon } from '@/components/OutlineIcons';
import VideoCard from '@/components/VideoCard';

interface SourceResultsDrawerProps {
  mounted: boolean;
  show: boolean;
  animating: boolean;
  selectedResults: SearchResult[];
  searchKeyword: string;
  onClose: () => void;
}

export function SourceResultsDrawer({
  mounted,
  show,
  animating,
  selectedResults,
  searchKeyword,
  onClose,
}: SourceResultsDrawerProps) {
  if (!mounted || !show) return null;

  return createPortal(
    <>
      <div
        className={`fixed inset-0 z-[998] transition-colors duration-300 ${
          animating ? 'bg-black/50' : 'bg-black/0'
        }`}
        onClick={onClose}
      />

      <div
        className={`fixed inset-y-0 right-0 z-[1000] w-full sm:w-3/4 md:w-2/3 lg:w-3/5 xl:w-1/2 bg-white dark:bg-gray-800 shadow-2xl transition-transform duration-300 ease-in-out flex flex-col ${
          animating ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className='flex justify-between items-center p-4 sm:p-6 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 sticky top-0 z-10 shadow-sm'>
          <div className='flex-1 min-w-0 mr-4'>
            <div className='flex items-center gap-2'>
              <h3 className='text-lg sm:text-xl font-semibold text-gray-900 dark:text-white'>
                搜索结果
              </h3>
              <span className='px-2 py-1 text-xs font-medium bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 rounded-full'>
                {selectedResults.length}
              </span>
            </div>
            {selectedResults.length > 0 && (
              <div className='flex items-center gap-2 mt-1'>
                <p className='text-sm text-gray-500 dark:text-gray-400'>
                  来源: {selectedResults[0].source_name}
                </p>
                <span className='text-gray-300 dark:text-gray-600'>•</span>
                <p className='text-sm text-gray-500 dark:text-gray-400'>
                  关键词: {searchKeyword}
                </p>
              </div>
            )}
          </div>
          <button
            onClick={onClose}
            className='flex-shrink-0 p-2 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors'
            title='关闭 (ESC)'
          >
            <XMarkIcon className='w-6 h-6' />
          </button>
        </div>

        <div className='flex-1 overflow-y-auto p-4 sm:p-6 bg-gray-50 dark:bg-gray-900'>
          {selectedResults.length > 0 ? (
            <div className='grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4'>
              {selectedResults.map((result, index) => (
                <VideoCard
                  key={`${result.source}-${result.id}-${index}`}
                  id={result.id}
                  title={result.title}
                  poster={result.poster}
                  year={result.year}
                  episodes={result.episodes.length}
                  source={result.source}
                  source_name={result.source_name}
                  from='search'
                  type={result.type_name}
                  rate={result.desc}
                />
              ))}
            </div>
          ) : (
            <div className='flex flex-col items-center justify-center h-full text-center py-12'>
              <MagnifyingGlassIcon className='w-16 h-16 text-gray-300 dark:text-gray-600 mb-4' />
              <p className='text-gray-500 dark:text-gray-400 text-lg'>
                暂无搜索结果
              </p>
            </div>
          )}
        </div>
      </div>
    </>,
    document.body,
  );
}
