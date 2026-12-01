'use client';

import { ChevronUp } from 'lucide-react';
import Image from 'next/image';

import { PlayRecord, ReleaseCalendarItem, UserPlayStat } from '@/lib/types';
import { WatchingUpdate } from '@/lib/watching-updates';

import VideoCard from '@/components/VideoCard';

import {
  formatDateTime,
  formatTime,
  getProgressPercentage,
} from './playStatsShared';
import { PersonalOverview } from './StatsOverview';

interface PersonalStatsPanelProps {
  userStats: UserPlayStat & { registrationDays: number };
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  watchingUpdates: WatchingUpdate | null;
  upcomingReleases: ReleaseCalendarItem[];
  upcomingLoading: boolean;
  upcomingInitialized: boolean;
  onNavigateReleaseCalendar: () => void;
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
  upcomingReleases,
  upcomingLoading,
  upcomingInitialized,
  onNavigateReleaseCalendar,
  handlePlayRecord,
  showBackToTop,
  scrollToTop,
}: PersonalStatsPanelProps) => {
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

        {/* 即将上映卡片 */}
        {(upcomingInitialized || upcomingLoading) && (
          <div className='mb-8'>
            <div className='rounded-2xl border border-[#303632] bg-[#191d1b] p-4 text-white sm:p-6'>
              <div className='flex items-center justify-between mb-4'>
                <div>
                  <h3 className='text-lg font-bold flex items-center gap-2'>
                    即将上映
                  </h3>
                  <p className='text-[#c3cec6] text-sm mt-1'>
                    {upcomingLoading
                      ? '正在获取最新内容...'
                      : `未来两周将有 ${upcomingReleases.length} 部新内容上线`}
                  </p>
                </div>
                <button
                  onClick={() => onNavigateReleaseCalendar()}
                  className='bg-white/20 hover:bg-white/30 px-4 py-2 rounded-lg text-sm transition-colors flex items-center gap-2'
                >
                  <span>查看全部</span>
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
                      d='M9 5l7 7-7 7'
                    />
                  </svg>
                </button>
              </div>

              {/* 垂直分组显示：电影一行，电视剧一行 */}
              <div>
                {upcomingLoading ? (
                  // Loading skeleton
                  Array.from({ length: 3 }).map((_, index) => (
                    <div
                      key={`loading-${index}`}
                      className='min-w-[140px] bg-white/10 backdrop-blur-sm rounded-lg p-3 border border-white/20 animate-pulse'
                    >
                      <div className='h-4 bg-white/20 rounded mb-2'></div>
                      <div className='h-3 bg-white/20 rounded mb-2 w-1/2'></div>
                      <div className='h-3 bg-white/20 rounded w-2/3'></div>
                    </div>
                  ))
                ) : (
                  <div className='flex flex-col gap-6'>
                    {/* 电影部分 */}
                    {upcomingReleases.filter((item) => item.type === 'movie')
                      .length > 0 && (
                      <div className='w-full'>
                        <div className='text-sm font-medium text-[#c3cec6] mb-3 flex items-center gap-2 border-b border-white/20 pb-2'>
                          电影
                        </div>
                        <div className='flex space-x-3 overflow-x-auto pb-1 w-full'>
                          {upcomingReleases
                            .filter((item) => item.type === 'movie')
                            .slice(0, 7)
                            .map((item) => (
                              <div
                                key={item.id}
                                className='min-w-[140px] bg-white/10 backdrop-blur-sm rounded-lg p-3 border border-white/20 flex-shrink-0'
                              >
                                <div
                                  className='text-sm font-medium mb-1 line-clamp-2'
                                  title={item.title}
                                >
                                  {item.title}
                                </div>
                                <div className='text-xs text-[#a0aaa4] mb-1'>
                                  {new Date(
                                    item.releaseDate,
                                  ).toLocaleDateString('zh-CN', {
                                    month: 'short',
                                    day: 'numeric',
                                  })}
                                </div>
                                <div className='text-xs text-[#a0aaa4] truncate'>
                                  {item.region}
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                    {/* 电视剧部分 */}
                    {upcomingReleases.filter((item) => item.type === 'tv')
                      .length > 0 && (
                      <div className='w-full'>
                        <div className='text-sm font-medium text-[#c3cec6] mb-3 flex items-center gap-2 border-b border-white/20 pb-2'>
                          电视剧
                        </div>
                        <div className='flex space-x-3 overflow-x-auto pb-1 w-full'>
                          {upcomingReleases
                            .filter((item) => item.type === 'tv')
                            .slice(0, 7)
                            .map((item) => (
                              <div
                                key={item.id}
                                className='min-w-[140px] bg-white/10 backdrop-blur-sm rounded-lg p-3 border border-white/20 flex-shrink-0'
                              >
                                <div
                                  className='text-sm font-medium mb-1 line-clamp-2'
                                  title={item.title}
                                >
                                  {item.title}
                                </div>
                                <div className='text-xs text-[#a0aaa4] mb-1'>
                                  {new Date(
                                    item.releaseDate,
                                  ).toLocaleDateString('zh-CN', {
                                    month: 'short',
                                    day: 'numeric',
                                  })}
                                </div>
                                <div className='text-xs text-[#a0aaa4] truncate'>
                                  {item.region}
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                    {/* 空状态提示 */}
                    {upcomingReleases.length === 0 &&
                      !upcomingLoading &&
                      upcomingInitialized && (
                        <div className='text-center py-6'>
                          <div className='text-[#c3cec6] text-sm mb-2'>📅</div>
                          <div className='text-[#c3cec6] text-sm'>
                            暂无即将上映的内容
                          </div>
                          <div className='text-[#a0aaa4] text-xs mt-1'>
                            数据获取可能失败，请尝试刷新
                          </div>
                        </div>
                      )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 有新集数的剧集 */}
        {watchingUpdates &&
          watchingUpdates.updatedSeries.filter((series) => series.hasNewEpisode)
            .length > 0 && (
            <div className='mb-8'>
              <div className='flex items-center gap-2 mb-4'>
                <h2 className='text-xl font-semibold text-gray-900 dark:text-white'>
                  有新集数
                </h2>
                <div className='flex items-center gap-1'>
                  <div className='w-2 h-2 bg-[#90ef38] rounded-full'></div>
                  <span className='text-sm text-[#90ef38] font-medium'>
                    {
                      watchingUpdates.updatedSeries.filter(
                        (series) => series.hasNewEpisode,
                      ).length
                    }
                    部剧集有更新
                  </span>
                </div>
              </div>

              {/* 移动端网格布局 */}
              <div className='sm:hidden'>
                <div className='grid grid-cols-2 gap-x-4 gap-y-8 pt-4 pb-6'>
                  {watchingUpdates.updatedSeries
                    .filter((series) => series.hasNewEpisode)
                    .map((series, index) => (
                      <div
                        key={`new-${series.title}_${series.year}_${index}`}
                        className='relative w-full'
                      >
                        <div className='relative'>
                          <VideoCard
                            title={series.title}
                            poster={series.cover || ''}
                            year={series.year}
                            douban_id={series.douban_id}
                            from='playrecord'
                            progress={0}
                            currentEpisode={series.currentEpisode}
                            episodes={series.totalEpisodes}
                            source_name={series.source_name}
                            source={series.source_name}
                            id={`${series.title}_${series.year}`}
                            onDelete={undefined}
                            remarks={series.remarks}
                          />
                          {/* 新集数提示光环效果 */}
                          <div className='absolute inset-0 rounded-lg ring-2 ring-[#a4ef69] ring-opacity-50 animate-pulse pointer-events-none z-[501]'></div>
                        </div>
                        {/* 新集数徽章 */}
                        <div className='absolute -top-2 -right-2 bg-[#a4ef69] text-[#152212] text-xs px-2 py-1 rounded-full shadow-lg z-[502]'>
                          +{series.newEpisodes}集
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              {/* 桌面端网格布局 */}
              <div className='hidden sm:block'>
                <div className='grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-6 gap-y-10 pt-6 pb-8'>
                  {watchingUpdates.updatedSeries
                    .filter((series) => series.hasNewEpisode)
                    .map((series, index) => (
                      <div
                        key={`new-${series.title}_${series.year}_${index}`}
                        className='relative w-full'
                      >
                        <div className='relative'>
                          <VideoCard
                            title={series.title}
                            poster={series.cover || ''}
                            year={series.year}
                            douban_id={series.douban_id}
                            from='playrecord'
                            progress={0}
                            currentEpisode={series.currentEpisode}
                            episodes={series.totalEpisodes}
                            source_name={series.source_name}
                            source={series.source_name}
                            id={`${series.title}_${series.year}`}
                            onDelete={undefined}
                            remarks={series.remarks}
                          />
                          {/* 新集数提示光环效果 */}
                          <div className='absolute inset-0 rounded-lg ring-2 ring-[#a4ef69] ring-opacity-50 animate-pulse pointer-events-none z-[501]'></div>
                        </div>
                        {/* 新集数徽章 */}
                        <div className='absolute -top-2 -right-2 bg-[#a4ef69] text-[#152212] text-xs px-2 py-1 rounded-full shadow-lg z-[502]'>
                          +{series.newEpisodes}集
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          )}

        {/* 继续观看的剧集 */}
        {watchingUpdates &&
          watchingUpdates.updatedSeries.filter(
            (series) => series.hasContinueWatching && !series.hasNewEpisode,
          ).length > 0 && (
            <div className='mb-8'>
              <div className='flex items-center gap-2 mb-4'>
                <h2 className='text-xl font-semibold text-gray-900 dark:text-white'>
                  继续观看
                </h2>
                <div className='flex items-center gap-1'>
                  <div className='w-2 h-2 bg-[#00b84d] rounded-full animate-pulse'></div>
                  <span className='text-sm text-[#57e07a] font-medium'>
                    {
                      watchingUpdates.updatedSeries.filter(
                        (series) =>
                          series.hasContinueWatching && !series.hasNewEpisode,
                      ).length
                    }
                    部剧集待续看
                  </span>
                </div>
              </div>

              {/* 移动端网格布局 */}
              <div className='sm:hidden'>
                <div className='grid grid-cols-2 gap-x-4 gap-y-8 pt-4 pb-6'>
                  {watchingUpdates.updatedSeries
                    .filter(
                      (series) =>
                        series.hasContinueWatching && !series.hasNewEpisode,
                    )
                    .map((series, index) => (
                      <div
                        key={`continue-${series.title}_${series.year}_${index}`}
                        className='relative w-full'
                      >
                        <div className='relative'>
                          <VideoCard
                            title={series.title}
                            poster={series.cover || ''}
                            year={series.year}
                            douban_id={series.douban_id}
                            from='playrecord'
                            progress={0}
                            currentEpisode={series.currentEpisode}
                            episodes={series.totalEpisodes}
                            source_name={series.source_name}
                            source={series.source_name}
                            id={`${series.title}_${series.year}`}
                            onDelete={undefined}
                            remarks={series.remarks}
                          />
                          {/* 继续观看提示光环效果 */}
                          <div className='absolute inset-0 rounded-lg ring-2 ring-[#57e07a] ring-opacity-50 animate-pulse pointer-events-none z-[501]'></div>
                        </div>
                        {/* 继续观看标识 */}
                        <div className='absolute -top-2 -right-2 bg-[#24432c] text-white text-xs px-2 py-1 rounded-full shadow-lg z-[502]'>
                          继续观看
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              {/* 桌面端网格布局 */}
              <div className='hidden sm:block'>
                <div className='grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-6 gap-y-10 pt-6 pb-8'>
                  {watchingUpdates.updatedSeries
                    .filter(
                      (series) =>
                        series.hasContinueWatching && !series.hasNewEpisode,
                    )
                    .map((series, index) => (
                      <div
                        key={`continue-${series.title}_${series.year}_${index}`}
                        className='relative w-full'
                      >
                        <div className='relative'>
                          <VideoCard
                            title={series.title}
                            poster={series.cover || ''}
                            year={series.year}
                            douban_id={series.douban_id}
                            from='playrecord'
                            progress={0}
                            currentEpisode={series.currentEpisode}
                            episodes={series.totalEpisodes}
                            source_name={series.source_name}
                            source={series.source_name}
                            id={`${series.title}_${series.year}`}
                            onDelete={undefined}
                            remarks={series.remarks}
                          />
                          {/* 继续观看提示光环效果 */}
                          <div className='absolute inset-0 rounded-lg ring-2 ring-[#57e07a] ring-opacity-50 animate-pulse pointer-events-none z-[501]'></div>
                        </div>
                        {/* 继续观看标识 */}
                        <div className='absolute -top-2 -right-2 bg-[#24432c] text-white text-xs px-2 py-1 rounded-full shadow-lg z-[502]'>
                          继续观看
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          )}

        {/* 历史观看记录 */}
        <div>
          <h3 className='text-xl font-semibold text-gray-900 dark:text-white mb-6'>
            {watchingUpdates &&
            (watchingUpdates.updatedCount > 0 ||
              watchingUpdates.continueWatchingCount > 0)
              ? '历史观看'
              : '观看记录'}
          </h3>
          {userStats.recentRecords && userStats.recentRecords.length > 0 ? (
            <div className='grid grid-cols-1 lg:grid-cols-2 gap-4'>
              {userStats.recentRecords.map((record: PlayRecord) => (
                <div
                  key={record.title + record.save_time}
                  className='flex items-center space-x-4 p-4 bg-white dark:bg-[#191b1e] rounded-lg border border-gray-200 dark:border-[#303337] cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors'
                  onClick={() => handlePlayRecord(record)}
                >
                  <div className='flex-shrink-0 w-16 h-20 bg-gray-200 dark:bg-gray-700 rounded overflow-hidden'>
                    {record.cover ? (
                      <Image
                        src={record.cover}
                        alt={record.title}
                        width={64}
                        height={80}
                        className='w-full h-full object-cover'
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    ) : (
                      <div className='w-full h-full flex items-center justify-center text-gray-400 dark:text-gray-500'>
                        <svg
                          className='w-8 h-8'
                          fill='none'
                          stroke='currentColor'
                          viewBox='0 0 24 24'
                        >
                          <path
                            strokeLinecap='round'
                            strokeLinejoin='round'
                            strokeWidth='2'
                            d='M7 4V2a1 1 0 011-1h8a1 1 0 011 1v2m0 0V1a1 1 0 011-1h2a1 1 0 011 1v18a1 1 0 01-1 1H4a1 1 0 01-1-1V1a1 1 0 011-1h2a1 1 0 011 1v3'
                          />
                        </svg>
                      </div>
                    )}
                  </div>
                  <div className='flex-1 min-w-0'>
                    <h6 className='text-sm font-medium text-gray-900 dark:text-gray-100 truncate mb-1'>
                      {record.title}
                    </h6>
                    <p className='text-xs text-gray-500 dark:text-gray-400 mb-2'>
                      来源: {record.source_name} | 年份: {record.year}
                    </p>
                    <p className='text-xs text-gray-500 dark:text-gray-400 mb-2'>
                      第 {record.index} 集 / 共 {record.total_episodes} 集
                    </p>
                    <div className='mt-2'>
                      <div className='flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 mb-1'>
                        <span>播放进度</span>
                        <span>
                          {formatTime(record.play_time)} /{' '}
                          {formatTime(record.total_time)} (
                          {getProgressPercentage(
                            record.play_time,
                            record.total_time,
                          )}
                          %)
                        </span>
                      </div>
                      <div className='w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5'>
                        <div
                          className='bg-[#00b84d] h-1.5 rounded-full transition-all duration-300'
                          style={{
                            width: `${getProgressPercentage(
                              record.play_time,
                              record.total_time,
                            )}%`,
                          }}
                        ></div>
                      </div>
                    </div>
                    <div className='text-xs text-gray-500 dark:text-gray-400 mt-2'>
                      {formatDateTime(record.save_time || 0)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className='text-center py-12 text-gray-500 dark:text-gray-400'>
              <svg
                className='w-16 h-16 mx-auto mb-4 text-gray-300 dark:text-gray-600'
                fill='none'
                stroke='currentColor'
                viewBox='0 0 24 24'
              >
                <path
                  strokeLinecap='round'
                  strokeLinejoin='round'
                  strokeWidth='2'
                  d='M9.172 16.172a4 4 0 015.656 0M9 12h6m-6-4h6m2 5.291A7.962 7.962 0 0012 15c-2.239 0-4.236.18-6.101.532C4.294 15.661 4 16.28 4 16.917V19a2 2 0 002 2h12a2 2 0 002-2v-2.083c0-.636-.293-1.256-.899-1.385A7.962 7.962 0 0012 15z'
                />
              </svg>
              <p>暂无播放记录</p>
            </div>
          )}
        </div>
      </div>

      {/* 返回顶部悬浮按钮 */}
      <button
        onClick={scrollToTop}
        className={`fixed bottom-20 md:bottom-6 right-6 z-[500] w-12 h-12 bg-green-500/90 hover:bg-green-500 text-white rounded-full shadow-lg backdrop-blur-sm transition-all duration-300 ease-in-out flex items-center justify-center group ${
          showBackToTop
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-4 pointer-events-none'
        }`}
        aria-label='返回顶部'
      >
        <ChevronUp className='w-6 h-6 transition-transform group-hover:scale-110' />
      </button>
    </>
  );
};

export default PersonalStatsPanel;
