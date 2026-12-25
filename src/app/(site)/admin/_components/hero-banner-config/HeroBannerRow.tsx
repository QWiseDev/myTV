'use client';

import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Image as ImageIcon, Pencil, Trash2 } from 'lucide-react';
import type { CSSProperties } from 'react';

import type { HeroBannerItem } from '@/lib/admin.types';
import { processImageUrl } from '@/lib/utils';

import { HERO_SLIDE_TOTAL } from '@/components/hero-carousel/types';

import { buttonStyles } from '../adminShared';

interface HeroBannerRowProps {
  banner: HeroBannerItem;
  slot?: number;
  isToggling: boolean;
  isDeleting: boolean;
  onEdit: (banner: HeroBannerItem) => void;
  onToggleEnable: (banner: HeroBannerItem) => void;
  onDelete: (banner: HeroBannerItem) => void;
}

export const HeroBannerRow = ({
  banner,
  slot,
  isToggling,
  isDeleting,
  onEdit,
  onToggleEnable,
  onDelete,
}: HeroBannerRowProps) => {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: banner.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  } as CSSProperties;

  const previewUrl = banner.backdrop || banner.poster || '';
  const inActiveRange = slot !== undefined && slot <= HERO_SLIDE_TOTAL;

  return (
    <tr
      ref={setNodeRef}
      style={style}
      className='hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors select-none'
    >
      <td
        className='px-2 py-3 cursor-grab text-gray-400'
        style={{ touchAction: 'none' }}
        {...{ ...attributes, ...listeners }}
      >
        <GripVertical size={16} />
      </td>
      <td className='px-4 py-3'>
        <div className='flex items-center gap-3 min-w-[200px]'>
          <div className='relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-gray-200 dark:bg-gray-700 flex items-center justify-center'>
            {previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={processImageUrl(previewUrl)}
                alt={banner.title}
                referrerPolicy='no-referrer'
                className='h-full w-full object-cover'
              />
            ) : (
              <ImageIcon className='h-5 w-5 text-gray-400' />
            )}
          </div>
          <div className='min-w-0'>
            <div className='flex items-center gap-2'>
              <span className='font-medium text-sm text-gray-900 dark:text-gray-100 truncate max-w-[14rem]'>
                {banner.title}
              </span>
              {banner.badgeLabel && (
                <span className='shrink-0 rounded bg-green-100 dark:bg-green-900/30 px-1.5 py-0.5 text-[11px] text-green-700 dark:text-green-300'>
                  {banner.badgeLabel}
                </span>
              )}
            </div>
            <div className='mt-0.5 flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400'>
              {banner.year && <span>{banner.year}</span>}
              {banner.rate && <span>{banner.rate}分</span>}
              {banner.backdrop ? (
                <span className='text-emerald-600 dark:text-emerald-400'>
                  自定义横图
                </span>
              ) : (
                <span>自动横图</span>
              )}
              {banner.href && (
                <span className='truncate max-w-[12rem]' title={banner.href}>
                  链接: {banner.href}
                </span>
              )}
            </div>
          </div>
        </div>
      </td>
      <td className='px-4 py-3 whitespace-nowrap text-xs'>
        {banner.disabled ? (
          <span className='px-2 py-1 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'>
            已禁用
          </span>
        ) : inActiveRange ? (
          <span className='px-2 py-1 rounded-full bg-green-100 dark:bg-green-900/20 text-green-800 dark:text-green-300'>
            第 {slot} 帧优先
          </span>
        ) : (
          <span className='px-2 py-1 rounded-full bg-amber-100 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300'>
            备用（第 {slot} 位）
          </span>
        )}
      </td>
      <td className='px-4 py-3 whitespace-nowrap text-right text-sm font-medium space-x-2'>
        <button
          type='button'
          onClick={() => onEdit(banner)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${buttonStyles.roundedSecondary}`}
        >
          <Pencil size={12} />
          编辑
        </button>
        <button
          type='button'
          onClick={() => onToggleEnable(banner)}
          disabled={isToggling}
          className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-medium ${
            !banner.disabled
              ? buttonStyles.roundedDanger
              : buttonStyles.roundedSuccess
          } transition-colors ${isToggling ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          {!banner.disabled ? '禁用' : '启用'}
        </button>
        <button
          type='button'
          onClick={() => onDelete(banner)}
          disabled={isDeleting}
          className={`inline-flex items-center gap-1 ${buttonStyles.roundedSecondary} ${
            isDeleting ? 'opacity-50 cursor-not-allowed' : ''
          }`}
        >
          <Trash2 size={12} />
          删除
        </button>
      </td>
    </tr>
  );
};
