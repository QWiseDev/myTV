'use client';

import { PlayRecord, UserPlayStat } from '@/lib/types';
import { WatchingUpdate } from '@/lib/watching-updates';

import {
  PersonalWatchHistorySection,
  PlayStatsBackToTopButton,
} from './PersonalWatchHistorySection';
import { PersonalOverview } from './StatsOverview';
import UpcomingReleasesCard from './UpcomingReleasesCard';

interface PersonalStatsPanelProps {
  userStats: UserPlayStat & { registrationDays: number };
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  watchingUpdates: WatchingUpdate | null;
  revision: number;
  handlePlayRecord: (record: PlayRecord) => void;
  showBackToTop: boolean;
  scrollToTop: () => void;
}

const PersonalStatsPanel = ({
  userStats,
  loading,
  error,
  onRefresh,
  watchingUpdates,
  revision,
  handlePlayRecord,
  showBackToTop,
  scrollToTop,
}: PersonalStatsPanelProps) => {
  const recentTitle =
    watchingUpdates &&
    (watchingUpdates.updatedCount > 0 ||
      watchingUpdates.continueWatchingCount > 0)
      ? '历史观看'
      : '观看记录';

  return (
    <>
      <div className='max-w-7xl mx-auto px-2 py-5 sm:px-5 sm:py-8'>
        {/* 页面标题和刷新按钮 */}
        <div className='flex flex-wrap gap-3 justify-between items-center mb-6'>
          <div>
            <h1 className='text-3xl font-bold text-gray-900 dark:text-white'>
              个人统计
            </h1>
            <p className='text-gray-600 dark:text-gray-400 mt-2'>
              时长按保留记录中的播放进度累计。
            </p>
          </div>
          <div className='shrink-0'>
            <button
              type='button'
              onClick={onRefresh}
              disabled={loading}
              className='px-4 py-2 bg-[#90ef38] hover:bg-[#a4f76a] disabled:opacity-60 text-[#13200e] font-semibold text-sm rounded-full transition-colors flex items-center space-x-2'
            >
              <svg
                className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
                fill='none'
                stroke='currentColor'
                viewBox='0 0 24 24'
              >
                <path
                  strokeLinecap='round'
                  strokeLinejoin='round'
                  strokeWidth='2'
                  d='M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15'
                />
              </svg>
              <span>{loading ? '刷新中...' : '刷新数据'}</span>
            </button>
          </div>
        </div>

        {/* 错误提示 */}
        {error && (
          <div className='mb-8 p-4 bg-red-50 dark:bg-red-900/20 rounded-lg border border-red-200 dark:border-red-800'>
            <div className='flex items-center space-x-3'>
              <div className='text-red-600 dark:text-red-400'>
                <svg
                  className='w-5 h-5'
                  fill='none'
                  stroke='currentColor'
                  viewBox='0 0 24 24'
                >
                  <path
                    strokeLinecap='round'
                    strokeLinejoin='round'
                    strokeWidth='2'
                    d='M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z'
                  />
                </svg>
              </div>
              <div>
                <h4 className='text-sm font-medium text-red-800 dark:text-red-300'>
                  获取个人统计失败
                </h4>
                <p className='text-red-700 dark:text-red-400 text-sm mt-1'>
                  {error}
                </p>
              </div>
            </div>
          </div>
        )}

        <PersonalOverview stats={userStats} updates={watchingUpdates} />

        <UpcomingReleasesCard revision={revision} />

        <PersonalWatchHistorySection
          watchingUpdates={watchingUpdates}
          recentRecords={userStats.recentRecords}
          recentTitle={recentTitle}
          onPlayRecord={handlePlayRecord}
        />
      </div>

      <PlayStatsBackToTopButton visible={showBackToTop} onClick={scrollToTop} />
    </>
  );
};

export default PersonalStatsPanel;
