'use client';

import { ChevronUp } from 'lucide-react';
import Image from 'next/image';
import { useMemo, useState } from 'react';

import { PlayRecord } from '@/lib/types';
import { WatchingUpdate } from '@/lib/watching-updates';

import VideoCard from '@/components/VideoCard';

import {
  formatDateTime,
  formatTime,
  getProgressPercentage,
} from './playStatsShared';

interface PersonalWatchHistorySectionProps {
  watchingUpdates: WatchingUpdate | null;
  recentRecords?: PlayRecord[];
  recentTitle: string;
  onPlayRecord: (record: PlayRecord) => void;
}

const PlayRecordCard = ({
  record,
  onPlayRecord,
}: {
  record: PlayRecord;
  onPlayRecord: (record: PlayRecord) => void;
}) => {
  const [coverFailed, setCoverFailed] = useState(false);
  const progressPct = getProgressPercentage(
    record.play_time,
    record.total_time,
  );

  return (
    <div
      role='button'
      tabIndex={0}
      className='flex items-center space-x-4 p-4 bg-white dark:bg-[#191b1e] rounded-lg border border-gray-200 dark:border-[#303337] cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00b84d]'
      onClick={() => onPlayRecord(record)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPlayRecord(record);
        }
      }}
    >
      <div className='flex-shrink-0 w-16 h-20 bg-gray-200 dark:bg-gray-700 rounded overflow-hidden'>
        {record.cover && !coverFailed ? (
          <Image
            src={record.cover}
            alt={record.title}
            width={64}
            height={80}
            className='w-full h-full object-cover'
            onError={() => setCoverFailed(true)}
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
              {formatTime(record.play_time)} / {formatTime(record.total_time)} (
              {progressPct}%)
            </span>
          </div>
          <div className='w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5'>
            <div
              className='bg-[#00b84d] h-1.5 rounded-full transition-all duration-300'
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
        <div className='text-xs text-gray-500 dark:text-gray-400 mt-2'>
          {formatDateTime(record.save_time || 0)}
        </div>
      </div>
    </div>
  );
};

export const PersonalWatchHistorySection = ({
  watchingUpdates,
  recentRecords,
  recentTitle,
  onPlayRecord,
}: PersonalWatchHistorySectionProps) => {
  const { newEpisodeSeries, continueWatchingSeries } = useMemo(() => {
    const list = watchingUpdates?.updatedSeries ?? [];
    return {
      newEpisodeSeries: list.filter((series) => series.hasNewEpisode),
      continueWatchingSeries: list.filter(
        (series) => series.hasContinueWatching && !series.hasNewEpisode,
      ),
    };
  }, [watchingUpdates]);

  return (
    <>
      {/* 有新集数的剧集（单一响应式网格，避免移动端/桌面端重复挂载 DOM） */}
      {newEpisodeSeries.length > 0 && (
        <div className='mb-8'>
          <div className='flex items-center gap-2 mb-4'>
            <h2 className='text-xl font-semibold text-gray-900 dark:text-white'>
              有新集数
            </h2>
            <div className='flex items-center gap-1'>
              <div className='w-2 h-2 bg-[#90ef38] rounded-full' />
              <span className='text-sm text-[#90ef38] font-medium'>
                {newEpisodeSeries.length}部剧集有更新
              </span>
            </div>
          </div>

          <div className='grid grid-cols-2 gap-x-4 gap-y-8 pt-4 pb-6 sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))] sm:gap-x-6 sm:gap-y-10 sm:pt-6 sm:pb-8'>
            {newEpisodeSeries.map((series, index) => (
              <div
                key={`new-${series.sourceKey}_${series.videoId}_${index}`}
                className='relative w-full group/card'
              >
                <div className='relative group-hover/card:z-[500] transition-all duration-300 ease-in-out'>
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
                    source={series.sourceKey}
                    id={series.videoId}
                    onDelete={undefined}
                    remarks={series.remarks}
                  />
                  <div className='absolute inset-0 rounded-lg ring-2 ring-[#a4ef69]/50 animate-pulse pointer-events-none z-[501] transition-transform duration-300 ease-in-out group-hover/card:scale-[1.05]' />
                </div>
                <div className='absolute -top-2 -right-2 bg-[#a4ef69] text-[#152212] text-xs px-2 py-1 rounded-full shadow-lg z-[502]'>
                  +{series.newEpisodes}集
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 继续观看的剧集 */}
      {continueWatchingSeries.length > 0 && (
        <div className='mb-8'>
          <div className='flex items-center gap-2 mb-4'>
            <h2 className='text-xl font-semibold text-gray-900 dark:text-white'>
              继续观看
            </h2>
            <div className='flex items-center gap-1'>
              <div className='w-2 h-2 bg-[#00b84d] rounded-full animate-pulse' />
              <span className='text-sm text-[#57e07a] font-medium'>
                {continueWatchingSeries.length}部剧集待续看
              </span>
            </div>
          </div>

          <div className='grid grid-cols-2 gap-x-4 gap-y-8 pt-4 pb-6 sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))] sm:gap-x-6 sm:gap-y-10 sm:pt-6 sm:pb-8'>
            {continueWatchingSeries.map((series, index) => (
              <div
                key={`continue-${series.sourceKey}_${series.videoId}_${index}`}
                className='relative w-full group/card'
              >
                <div className='relative group-hover/card:z-[500] transition-all duration-300 ease-in-out'>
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
                    source={series.sourceKey}
                    id={series.videoId}
                    onDelete={undefined}
                    remarks={series.remarks}
                  />
                  <div className='absolute inset-0 rounded-lg ring-2 ring-[#57e07a]/50 animate-pulse pointer-events-none z-[501] transition-transform duration-300 ease-in-out group-hover/card:scale-[1.05]' />
                </div>
                <div className='absolute -top-2 -right-2 bg-[#24432c] text-white text-xs px-2 py-1 rounded-full shadow-lg animate-pulse z-[502]'>
                  继续看
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 最近播放 / 历史观看记录 */}
      <div>
        <h3 className='text-xl font-semibold text-gray-900 dark:text-white mb-6'>
          {recentTitle}
        </h3>
        {recentRecords && recentRecords.length > 0 ? (
          <div className='grid grid-cols-1 lg:grid-cols-2 gap-4'>
            {recentRecords.map((record, index) => (
              <PlayRecordCard
                key={`${record.source_name}_${record.title}_${record.save_time}_${index}`}
                record={record}
                onPlayRecord={onPlayRecord}
              />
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
    </>
  );
};

export const PlayStatsBackToTopButton = ({
  visible,
  onClick,
}: {
  visible: boolean;
  onClick: () => void;
}) => (
  <button
    type='button'
    onClick={onClick}
    className={`fixed bottom-20 md:bottom-6 right-6 z-[500] w-12 h-12 bg-green-500/90 hover:bg-green-500 text-white rounded-full shadow-lg backdrop-blur-sm transition-all duration-300 ease-in-out flex items-center justify-center group ${
      visible
        ? 'opacity-100 translate-y-0 pointer-events-auto'
        : 'opacity-0 translate-y-4 pointer-events-none'
    }`}
    aria-label='返回顶部'
  >
    <ChevronUp className='w-6 h-6 transition-transform group-hover:scale-110' />
  </button>
);
