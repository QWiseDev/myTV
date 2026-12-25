'use client';

import { type LiveDataSource, trimLiveSourceFields } from './types';
import { buttonStyles } from '../adminShared';

interface LiveSourceFormProps {
  mode: 'add' | 'edit';
  value: LiveDataSource;
  isSubmitting: boolean;
  onChange: (patch: Partial<LiveDataSource>) => void;
  onSubmit: () => void;
  onCancel?: () => void;
}

export function LiveSourceForm({
  mode,
  value,
  isSubmitting,
  onChange,
  onSubmit,
  onCancel,
}: LiveSourceFormProps) {
  const isEdit = mode === 'edit';
  const trimmed = trimLiveSourceFields(value);
  const canSubmit = isEdit
    ? Boolean(trimmed.name && trimmed.url)
    : Boolean(trimmed.name && trimmed.key && trimmed.url);

  return (
    <div className='p-4 bg-gray-50 dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700 space-y-4'>
      {isEdit && (
        <div className='flex items-center justify-between'>
          <h5 className='text-sm font-medium text-gray-700 dark:text-gray-300'>
            编辑直播源: {value.name}
          </h5>
          <button
            type='button'
            onClick={onCancel}
            aria-label='关闭编辑表单'
            className='text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
          >
            ✕
          </button>
        </div>
      )}

      <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
        <div>
          {isEdit && (
            <label className='block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1'>
              名称
            </label>
          )}
          <input
            type='text'
            placeholder='名称'
            value={value.name}
            onChange={(e) => onChange({ name: e.target.value })}
            className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
          />
        </div>

        <div>
          {isEdit && (
            <label className='block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1'>
              Key (不可编辑)
            </label>
          )}
          <input
            type='text'
            placeholder='Key'
            value={value.key}
            disabled={isEdit}
            onChange={(e) => onChange({ key: e.target.value })}
            className={
              isEdit
                ? 'w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 cursor-not-allowed'
                : 'w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
            }
          />
        </div>

        <div>
          {isEdit && (
            <label className='block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1'>
              M3U 地址
            </label>
          )}
          <input
            type='text'
            placeholder='M3U 地址'
            value={value.url}
            onChange={(e) => onChange({ url: e.target.value })}
            className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
          />
        </div>

        <div>
          {isEdit && (
            <label className='block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1'>
              节目单地址（选填）
            </label>
          )}
          <input
            type='text'
            placeholder='节目单地址（选填）'
            value={value.epg ?? ''}
            onChange={(e) => onChange({ epg: e.target.value })}
            className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
          />
        </div>

        <div>
          {isEdit && (
            <label className='block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1'>
              自定义 UA（选填）
            </label>
          )}
          <input
            type='text'
            placeholder='自定义 UA（选填）'
            value={value.ua ?? ''}
            onChange={(e) => onChange({ ua: e.target.value })}
            className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
          />
        </div>

        <div className={isEdit ? 'flex items-end pb-2' : 'flex items-center'}>
          <label className='flex items-center space-x-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300'>
            <input
              type='checkbox'
              checked={Boolean(value.direct)}
              onChange={(e) => onChange({ direct: e.target.checked })}
              className='h-4 w-4 rounded border-gray-300 text-blue-600'
            />
            <span>浏览器直连（分片不经服务器，源需支持 CORS）</span>
          </label>
        </div>
      </div>

      <div className='flex justify-end space-x-2'>
        {isEdit && (
          <button
            type='button'
            onClick={onCancel}
            className={buttonStyles.secondary}
          >
            取消
          </button>
        )}
        <button
          type='button'
          onClick={onSubmit}
          disabled={!canSubmit || isSubmitting}
          className={`${isEdit ? '' : 'w-full sm:w-auto px-4 py-2 '}${
            !canSubmit || isSubmitting
              ? buttonStyles.disabled
              : buttonStyles.success
          }`}
        >
          {isEdit
            ? isSubmitting
              ? '保存中...'
              : '保存'
            : isSubmitting
              ? '添加中...'
              : '添加'}
        </button>
      </div>
    </div>
  );
}
