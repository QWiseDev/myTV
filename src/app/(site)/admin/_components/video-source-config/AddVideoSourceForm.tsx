'use client';

import type { Dispatch, SetStateAction } from 'react';

import type { DataSource } from './types';
import { buttonStyles } from '../adminShared';

interface AddVideoSourceFormProps {
  newSource: DataSource;
  setNewSource: Dispatch<SetStateAction<DataSource>>;
  onSubmit: () => void;
  submitting: boolean;
}

export function AddVideoSourceForm({
  newSource,
  setNewSource,
  onSubmit,
  submitting,
}: AddVideoSourceFormProps) {
  const submitDisabled =
    !newSource.name || !newSource.key || !newSource.api || submitting;

  return (
    <div className='p-4 bg-gray-50 dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700 space-y-4'>
      <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
        <input
          type='text'
          placeholder='名称'
          value={newSource.name}
          onChange={(e) =>
            setNewSource((prev) => ({ ...prev, name: e.target.value }))
          }
          className='px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
        />
        <input
          type='text'
          placeholder='Key'
          value={newSource.key}
          onChange={(e) =>
            setNewSource((prev) => ({ ...prev, key: e.target.value }))
          }
          className='px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
        />
        <input
          type='text'
          placeholder='API 地址'
          value={newSource.api}
          onChange={(e) =>
            setNewSource((prev) => ({ ...prev, api: e.target.value }))
          }
          className='px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
        />
        <input
          type='text'
          placeholder='Detail 地址（选填）'
          value={newSource.detail}
          onChange={(e) =>
            setNewSource((prev) => ({ ...prev, detail: e.target.value }))
          }
          className='px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
        />
      </div>
      <label className='flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300'>
        <input
          type='checkbox'
          checked={Boolean(newSource.adult)}
          onChange={(e) =>
            setNewSource((prev) => ({ ...prev, adult: e.target.checked }))
          }
          className='w-4 h-4 text-blue-600 bg-gray-100 border-gray-300 rounded focus:ring-blue-500 dark:focus:ring-blue-600 dark:ring-offset-gray-800 focus:ring-2 dark:bg-gray-700 dark:border-gray-600'
        />
        成人源（仅黄果模块可见，不参与全局搜索）
      </label>
      <div className='flex justify-end'>
        <button
          onClick={onSubmit}
          disabled={submitDisabled}
          className={`w-full sm:w-auto px-4 py-2 ${
            submitDisabled ? buttonStyles.disabled : buttonStyles.success
          }`}
        >
          {submitting ? '添加中...' : '添加'}
        </button>
      </div>
    </div>
  );
}
