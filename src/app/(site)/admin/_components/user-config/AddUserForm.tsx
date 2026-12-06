'use client';

import type { Dispatch, SetStateAction } from 'react';

import { buttonStyles } from '../adminShared';

export interface NewUserFormState {
  username: string;
  password: string;
  userGroup: string;
}

interface AddUserFormProps {
  newUser: NewUserFormState;
  setNewUser: Dispatch<SetStateAction<NewUserFormState>>;
  userGroups: Array<{ name: string; enabledApis?: string[] }>;
  submitting: boolean;
  onSubmit: () => void;
}

export function AddUserForm({
  newUser,
  setNewUser,
  userGroups,
  submitting,
  onSubmit,
}: AddUserFormProps) {
  const submitDisabled = !newUser.username || !newUser.password || submitting;

  return (
    <div className='mb-4 p-4 bg-gray-50 dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700'>
      <div className='space-y-4'>
        <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
          <input
            type='text'
            placeholder='用户名'
            value={newUser.username}
            onChange={(e) =>
              setNewUser((prev) => ({
                ...prev,
                username: e.target.value,
              }))
            }
            className='px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-green-500 focus:border-transparent'
          />
          <input
            type='password'
            placeholder='密码'
            value={newUser.password}
            onChange={(e) =>
              setNewUser((prev) => ({
                ...prev,
                password: e.target.value,
              }))
            }
            className='px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-green-500 focus:border-transparent'
          />
        </div>
        <div>
          <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
            用户组（可选）
          </label>
          <select
            value={newUser.userGroup}
            onChange={(e) =>
              setNewUser((prev) => ({
                ...prev,
                userGroup: e.target.value,
              }))
            }
            className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-green-500 focus:border-transparent'
          >
            <option value=''>无用户组（无限制）</option>
            {userGroups.map((group) => (
              <option key={group.name} value={group.name}>
                {group.name} (
                {group.enabledApis && group.enabledApis.length > 0
                  ? `${group.enabledApis.length} 个源`
                  : '无限制'}
                )
              </option>
            ))}
          </select>
        </div>
        <div className='flex justify-end'>
          <button
            onClick={onSubmit}
            disabled={submitDisabled}
            className={
              submitDisabled ? buttonStyles.disabled : buttonStyles.success
            }
          >
            {submitting ? '添加中...' : '添加'}
          </button>
        </div>
      </div>
    </div>
  );
}
