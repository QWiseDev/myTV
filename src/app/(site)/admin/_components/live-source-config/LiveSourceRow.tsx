'use client';

import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import type { CSSProperties } from 'react';

import type { LiveDataSource } from './types';
import { buttonStyles } from '../adminShared';

interface LiveSourceRowProps {
  liveSource: LiveDataSource;
  isSpeedTesting: boolean;
  isToggling: boolean;
  isEditing: boolean;
  isDeleting: boolean;
  onSpeedTest: (key: string, name: string) => void;
  onToggleEnable: (key: string) => void;
  onEdit: (liveSource: LiveDataSource) => void;
  onDelete: (key: string) => void;
}

export const LiveSourceRow = ({
  liveSource,
  isSpeedTesting,
  isToggling,
  isEditing,
  isDeleting,
  onSpeedTest,
  onToggleEnable,
  onEdit,
  onDelete,
}: LiveSourceRowProps) => {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: liveSource.key });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  } as CSSProperties;

  return (
    <tr
      ref={setNodeRef}
      style={style}
      className='hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors select-none'
    >
      <td
        className='px-2 py-4 cursor-grab text-gray-400'
        style={{ touchAction: 'none' }}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={16} />
      </td>
      <td className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100'>
        {liveSource.name}
      </td>
      <td className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100'>
        {liveSource.key}
      </td>
      <td
        className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 max-w-[12rem] truncate'
        title={liveSource.url}
      >
        {liveSource.url}
      </td>
      <td
        className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 max-w-[8rem] truncate'
        title={liveSource.epg || '-'}
      >
        {liveSource.epg || '-'}
      </td>
      <td
        className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 max-w-[8rem] truncate'
        title={liveSource.ua || '-'}
      >
        {liveSource.ua || '-'}
      </td>
      <td className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 text-center'>
        {liveSource.channelNumber && liveSource.channelNumber > 0
          ? liveSource.channelNumber
          : '-'}
      </td>
      <td className='px-6 py-4 whitespace-nowrap max-w-[1rem]'>
        <div className='flex items-center space-x-1'>
          <span
            className={`px-2 py-1 text-xs rounded-full ${
              !liveSource.disabled
                ? 'bg-green-100 dark:bg-green-900/20 text-green-800 dark:text-green-300'
                : 'bg-red-100 dark:bg-red-900/20 text-red-800 dark:text-red-300'
            }`}
          >
            {!liveSource.disabled ? '启用中' : '已禁用'}
          </span>
          {liveSource.direct && (
            <span className='px-2 py-1 text-xs rounded-full bg-blue-100 dark:bg-blue-900/20 text-blue-800 dark:text-blue-300'>
              直连
            </span>
          )}
        </div>
      </td>
      <td className='px-6 py-4 whitespace-nowrap text-right text-sm font-medium space-x-2'>
        <button
          type='button'
          onClick={() => onSpeedTest(liveSource.key, liveSource.name)}
          disabled={isSpeedTesting}
          className={`${buttonStyles.roundedSecondary} ${
            isSpeedTesting ? 'opacity-50 cursor-not-allowed' : ''
          }`}
          title='测试全部频道速度并剔除死链与慢源'
        >
          {isSpeedTesting ? '测速中' : '测速'}
        </button>
        <button
          type='button'
          onClick={() => onToggleEnable(liveSource.key)}
          disabled={isToggling}
          className={`inline-flex items-center px-3 py-1.5 rounded-full text-xs font-medium ${
            !liveSource.disabled
              ? buttonStyles.roundedDanger
              : buttonStyles.roundedSuccess
          } transition-colors ${isToggling ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          {!liveSource.disabled ? '禁用' : '启用'}
        </button>
        {liveSource.from !== 'config' && (
          <>
            <button
              type='button'
              onClick={() => onEdit(liveSource)}
              disabled={isEditing}
              className={`${buttonStyles.roundedPrimary} ${
                isEditing ? 'opacity-50 cursor-not-allowed' : ''
              }`}
            >
              编辑
            </button>
            <button
              type='button'
              onClick={() => onDelete(liveSource.key)}
              disabled={isDeleting}
              className={`${buttonStyles.roundedSecondary} ${
                isDeleting ? 'opacity-50 cursor-not-allowed' : ''
              }`}
            >
              删除
            </button>
          </>
        )}
      </td>
    </tr>
  );
};
