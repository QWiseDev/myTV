'use client';

import { ArrowPathIcon } from '@/components/OutlineIcons';

import type { SourceTestStats } from './sourceTestUtils';

interface SourceTestStatsPanelProps {
  stats: SourceTestStats;
  isAutoTestingVideos: boolean;
}

export function SourceTestStatsPanel({
  stats,
  isAutoTestingVideos,
}: SourceTestStatsPanelProps) {
  return (
    <div className='bg-white dark:bg-gray-800 rounded-lg p-4 sm:p-6 shadow-sm'>
      <h3 className='text-base sm:text-lg font-semibold text-gray-900 dark:text-white mb-3 sm:mb-4'>
        测试统计
      </h3>

      <div className='mb-4'>
        <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
          搜索测试
        </h4>
        <div className='grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4'>
          <div className='text-center'>
            <div className='text-2xl font-bold text-gray-900 dark:text-white'>
              {stats.total}
            </div>
            <div className='text-sm text-gray-600 dark:text-gray-400'>
              总源数
            </div>
          </div>
          <div className='text-center'>
            <div className='text-2xl font-bold text-green-600'>
              {stats.success}
            </div>
            <div className='text-sm text-gray-600 dark:text-gray-400'>成功</div>
          </div>
          <div className='text-center'>
            <div className='text-2xl font-bold text-red-600'>{stats.error}</div>
            <div className='text-sm text-gray-600 dark:text-gray-400'>失败</div>
          </div>
          <div className='text-center'>
            <div className='text-2xl font-bold text-yellow-600'>
              {stats.timeout}
            </div>
            <div className='text-sm text-gray-600 dark:text-gray-400'>超时</div>
          </div>
          <div className='text-center'>
            <div className='text-2xl font-bold text-blue-600'>
              {stats.testing}
            </div>
            <div className='text-sm text-gray-600 dark:text-gray-400'>
              测试中
            </div>
          </div>
        </div>
      </div>

      {(stats.videoTested > 0 || isAutoTestingVideos) && (
        <div className='pt-4 border-t border-gray-200 dark:border-gray-700'>
          <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
            视频测试 {isAutoTestingVideos && '(进行中)'}
            {stats.autoTested > 0 &&
              !isAutoTestingVideos &&
              `(含自动测试 ${stats.autoTested} 个)`}
          </h4>
          <div className='grid grid-cols-3 sm:grid-cols-3 gap-3 sm:gap-4'>
            <div className='text-center'>
              <div className='text-xl font-bold text-purple-600'>
                {isAutoTestingVideos ? (
                  <div className='flex items-center justify-center gap-2'>
                    <ArrowPathIcon className='w-5 h-5 animate-spin' />
                    <span>测试中</span>
                  </div>
                ) : (
                  stats.videoTested
                )}
              </div>
              <div className='text-sm text-gray-600 dark:text-gray-400'>
                {isAutoTestingVideos ? '正在测试' : '已测试'}
              </div>
            </div>
            <div className='text-center'>
              <div className='text-xl font-bold text-green-600'>
                {stats.videoSuccess}
              </div>
              <div className='text-sm text-gray-600 dark:text-gray-400'>
                可播放
              </div>
            </div>
            <div className='text-center'>
              <div className='text-xl font-bold text-red-600'>
                {stats.videoError}
              </div>
              <div className='text-sm text-gray-600 dark:text-gray-400'>
                播放异常
              </div>
            </div>
          </div>
        </div>
      )}

      <div className='mt-3 sm:mt-4 pt-3 sm:pt-4 border-t border-gray-200 dark:border-gray-700'>
        <div className='grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6'>
          <div>
            <h4 className='text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
              启用源 ({stats.enabledTotal})
            </h4>
            <div className='flex flex-wrap gap-2 sm:gap-4 text-xs sm:text-sm'>
              <span className='text-green-600'>
                成功: {stats.enabledSuccess}
              </span>
              <span className='text-red-600'>失败: {stats.enabledError}</span>
              <span className='text-yellow-600'>
                超时: {stats.enabledTimeout}
              </span>
              <span className='text-blue-600'>
                测试中: {stats.enabledTesting}
              </span>
            </div>
          </div>
          <div>
            <h4 className='text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
              禁用源 ({stats.disabledTotal})
            </h4>
            <div className='flex flex-wrap gap-2 sm:gap-4 text-xs sm:text-sm'>
              <span className='text-green-600'>
                成功: {stats.disabledSuccess}
              </span>
              <span className='text-red-600'>失败: {stats.disabledError}</span>
              <span className='text-yellow-600'>
                超时: {stats.disabledTimeout}
              </span>
              <span className='text-blue-600'>
                测试中: {stats.disabledTesting}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
