'use client';

import type { PlayTestStatus } from '@/hooks/usePlayTester';

import {
  ArrowPathIcon,
  CheckCircleIcon,
  ClockIcon,
  PlayIcon,
  XCircleIcon,
} from '@/components/OutlineIcons';

const COLOR_MAP: Record<PlayTestStatus['status'], string> = {
  idle: 'text-gray-500',
  testing: 'text-blue-600',
  success: 'text-green-600',
  error: 'text-red-600',
};

const LABEL_MAP: Record<PlayTestStatus['status'], string> = {
  idle: '未测试',
  testing: '检测中',
  success: '可播放',
  error: '异常',
};

export function SourceStatusIcon({
  status,
  disabled,
}: {
  status: string;
  disabled?: boolean;
}) {
  if (disabled) {
    return <div className='w-4 h-4 rounded-full bg-gray-400' title='已禁用' />;
  }

  switch (status) {
    case 'testing':
      return <ArrowPathIcon className='w-4 h-4 animate-spin text-blue-500' />;
    case 'success':
      return <CheckCircleIcon className='w-4 h-4 text-green-500' />;
    case 'error':
      return <XCircleIcon className='w-4 h-4 text-red-500' />;
    case 'timeout':
      return <ClockIcon className='w-4 h-4 text-yellow-500' />;
    default:
      return <div className='w-4 h-4 rounded-full bg-gray-300' />;
  }
}

export function SourcePlayStatusBadge({
  playStatus,
}: {
  playStatus?: PlayTestStatus;
}) {
  if (!playStatus) {
    return (
      <div className='text-xs text-gray-500 dark:text-gray-400'>
        播放检测：未测试
      </div>
    );
  }

  return (
    <div className='space-y-1'>
      <div
        className={`text-xs font-medium ${COLOR_MAP[playStatus.status]} flex items-center gap-1`}
        title={playStatus.message || playStatus.url}
      >
        <PlayIcon className='w-4 h-4' />
        <span>
          播放检测：{LABEL_MAP[playStatus.status]}
          {playStatus.autoTested && ' (自动)'}
          {playStatus.checkedAt
            ? ` (${new Date(playStatus.checkedAt).toLocaleTimeString()})`
            : ''}
        </span>
      </div>

      {playStatus.streamInfo && (
        <div className='text-xs text-gray-600 dark:text-gray-400 space-y-1'>
          <div className='flex items-center gap-2'>
            <span className='font-medium'>HLS流:</span>
            <span>{playStatus.totalStreams}个清晰度</span>
            {playStatus.resolution && <span>• {playStatus.resolution}</span>}
            {playStatus.bandwidth && <span>• {playStatus.bandwidth}</span>}
          </div>
          {(playStatus.maxResolution || playStatus.minResolution) && (
            <div className='flex items-center gap-2'>
              <span className='font-medium'>分辨率:</span>
              <span>
                {playStatus.minResolution} - {playStatus.maxResolution}
              </span>
            </div>
          )}
          {playStatus.codecSet && (
            <div className='flex items-center gap-2'>
              <span className='font-medium'>编码:</span>
              <span className='text-xs truncate max-w-[200px]'>
                {playStatus.codecSet}
              </span>
            </div>
          )}
          {playStatus.bandwidthRange && (
            <div className='flex items-center gap-2'>
              <span className='font-medium'>带宽范围:</span>
              <span>{playStatus.bandwidthRange}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
