'use client';

import {
  ArrowPathIcon,
  MagnifyingGlassIcon,
  PlayIcon,
} from '@/components/OutlineIcons';

interface SourceTestControlsProps {
  searchKeyword: string;
  onSearchKeywordChange: (value: string) => void;
  onlyEnabled: boolean;
  onOnlyEnabledChange: (checked: boolean) => void;
  autoPlayTest: boolean;
  onAutoPlayTestChange: (checked: boolean) => void;
  isTestingAll: boolean;
  isAutoTestingVideos: boolean;
  sourcesCount: number;
  hasSuccessResult: boolean;
  onTestAll: () => void;
  onManualAutoTestVideos: () => void;
}

export function SourceTestControls({
  searchKeyword,
  onSearchKeywordChange,
  onlyEnabled,
  onOnlyEnabledChange,
  autoPlayTest,
  onAutoPlayTestChange,
  isTestingAll,
  isAutoTestingVideos,
  sourcesCount,
  hasSuccessResult,
  onTestAll,
  onManualAutoTestVideos,
}: SourceTestControlsProps) {
  return (
    <div className='bg-white dark:bg-gray-800 rounded-lg p-4 sm:p-6 shadow-sm'>
      <div className='flex flex-col gap-3 sm:gap-4'>
        <div className='flex-1'>
          <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
            搜索关键词
          </label>
          <div className='relative'>
            <MagnifyingGlassIcon className='absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400' />
            <input
              type='text'
              value={searchKeyword}
              onChange={(e) => onSearchKeywordChange(e.target.value)}
              placeholder='输入要搜索的内容...'
              className='w-full pl-10 pr-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg 
                         bg-white dark:bg-gray-700 text-gray-900 dark:text-white
                         focus:ring-2 focus:ring-blue-500 focus:border-transparent'
            />
          </div>
        </div>

        <div className='flex flex-col sm:flex-row items-stretch sm:items-end gap-3'>
          <div className='flex flex-col sm:flex-row gap-3 sm:gap-4 flex-1'>
            <label className='flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 px-1'>
              <input
                type='checkbox'
                className='w-4 h-4 rounded border-gray-300 dark:border-gray-600'
                checked={onlyEnabled}
                onChange={(e) => onOnlyEnabledChange(e.target.checked)}
              />
              仅测试启用源
            </label>

            <label className='flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 px-1'>
              <input
                type='checkbox'
                className='w-4 h-4 rounded border-gray-300 dark:border-gray-600'
                checked={autoPlayTest}
                onChange={(e) => onAutoPlayTestChange(e.target.checked)}
              />
              自动播放测试
            </label>
          </div>

          <div className='flex flex-col sm:flex-row gap-2'>
            <button
              onClick={onTestAll}
              disabled={
                isTestingAll || !searchKeyword.trim() || sourcesCount === 0
              }
              className='px-4 sm:px-6 py-2.5 sm:py-2 bg-green-600 text-white rounded-lg hover:bg-green-700
                         disabled:bg-gray-400 disabled:cursor-not-allowed
                         flex items-center justify-center gap-2 whitespace-nowrap transition-colors'
            >
              {isTestingAll ? (
                <ArrowPathIcon className='w-4 h-4 animate-spin' />
              ) : (
                <PlayIcon className='w-4 h-4' />
              )}
              测试所有源
            </button>

            <button
              onClick={onManualAutoTestVideos}
              disabled={isAutoTestingVideos || !hasSuccessResult}
              className='px-4 sm:px-6 py-2.5 sm:py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700
                         disabled:bg-gray-400 disabled:cursor-not-allowed
                         flex items-center justify-center gap-2 whitespace-nowrap transition-colors'
            >
              {isAutoTestingVideos ? (
                <ArrowPathIcon className='w-4 h-4 animate-spin' />
              ) : (
                <PlayIcon className='w-4 h-4' />
              )}
              手动视频测试
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
