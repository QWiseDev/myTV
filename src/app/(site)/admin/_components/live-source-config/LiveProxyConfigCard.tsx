'use client';

import { buttonStyles } from '../adminShared';

interface LiveProxyConfigCardProps {
  proxyBase: string;
  proxyToken: string;
  isSaving: boolean;
  onProxyBaseChange: (value: string) => void;
  onProxyTokenChange: (value: string) => void;
  onSave: () => void;
}

export function LiveProxyConfigCard({
  proxyBase,
  proxyToken,
  isSaving,
  onProxyBaseChange,
  onProxyTokenChange,
  onSave,
}: LiveProxyConfigCardProps) {
  return (
    <div className='p-4 bg-gray-50 dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700 space-y-3'>
      <div className='flex items-center justify-between'>
        <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300'>
          分片代理（离直播源更近的服务器，可选）
        </h4>
        <button
          type='button'
          onClick={onSave}
          disabled={isSaving}
          className={`px-3 py-1.5 text-sm font-medium rounded-lg ${
            isSaving ? buttonStyles.disabled : buttonStyles.primary
          }`}
        >
          {isSaving ? '保存中...' : '保存代理配置'}
        </button>
      </div>
      <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
        <input
          type='text'
          placeholder='代理地址（如 https://x.x.x.x:8443/seg，留空走内置代理）'
          value={proxyBase}
          onChange={(e) => onProxyBaseChange(e.target.value)}
          className='px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm'
        />
        <input
          type='password'
          autoComplete='off'
          placeholder='代理 Token（与服务端 PROXY_TOKEN 一致）'
          value={proxyToken}
          onChange={(e) => onProxyTokenChange(e.target.value)}
          className='px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm'
        />
      </div>
      <p className='text-xs text-gray-500 dark:text-gray-400'>
        配置后分片与播放列表均经该服务代理，健康检查也按此路径探活；留空则由服务器环境变量决定。
      </p>
    </div>
  );
}
