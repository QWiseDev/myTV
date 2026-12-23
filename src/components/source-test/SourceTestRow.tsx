'use client';

import type { ReactNode } from 'react';

import type { ApiSite, SourceTestResult } from '@/lib/source-test';
import type { SearchResult } from '@/lib/types';

interface SourceTestRowProps {
  source: ApiSite;
  result?: SourceTestResult;
  statusIcon: ReactNode;
  playStatus: ReactNode;
  onViewResults: (results: SearchResult[]) => void;
  onOpenPlayTester: (source: ApiSite) => void;
  onTestSingle: (sourceKey: string) => void;
  onToggleSource: (source: ApiSite) => void;
}

export function SourceTestRow({
  source,
  result,
  statusIcon,
  playStatus,
  onViewResults,
  onOpenPlayTester,
  onTestSingle,
  onToggleSource,
}: SourceTestRowProps) {
  return (
    <div
      className={`border rounded-lg p-4 transition-all hover:shadow-md ${
        source.disabled
          ? 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900'
          : 'border-gray-200 dark:border-gray-700 hover:border-blue-300 dark:hover:border-blue-700'
      }`}
    >
      <div className='flex flex-col md:flex-row md:items-center md:justify-between gap-3'>
        <div className='flex items-center gap-3 flex-1'>
          {statusIcon}
          <div className='flex-1 min-w-0'>
            <div className='flex items-center gap-2 flex-wrap'>
              <span
                className={`font-medium ${
                  source.disabled
                    ? 'text-gray-500 dark:text-gray-400'
                    : 'text-gray-900 dark:text-white'
                }`}
              >
                {source.name}
              </span>
              {source.disabled && (
                <span className='px-2 py-1 text-xs bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded'>
                  已禁用
                </span>
              )}
            </div>
            <div className='text-sm text-gray-500 dark:text-gray-400 mt-1'>
              <div className='font-mono text-xs'>{source.key}</div>
              <div
                className='truncate hover:whitespace-normal hover:break-all transition-all cursor-pointer'
                title={source.api}
              >
                {source.api}
              </div>
            </div>
          </div>

          {result && (
            <div className='text-right min-w-0 hidden md:block'>
              <div className='text-sm text-gray-600 dark:text-gray-400'>
                {result.responseTime && `${result.responseTime}ms`}
              </div>
              {result.status === 'success' && (
                <div className='text-sm text-green-600 font-medium'>
                  {typeof result.resultCount === 'number'
                    ? result.resultCount
                    : result.results.length}{' '}
                  个结果
                  {typeof result.matchRate === 'number' && (
                    <span className='ml-2 text-gray-500'>
                      相关{Math.round((result.matchRate || 0) * 100)}%
                    </span>
                  )}
                </div>
              )}
              {result.status === 'error' && (
                <div className='text-sm text-red-600 font-medium'>请求失败</div>
              )}
              {result.status === 'timeout' && (
                <div className='text-sm text-yellow-600 font-medium'>
                  请求超时
                </div>
              )}
              {result.status === 'testing' && (
                <div className='text-sm text-blue-600 font-medium'>
                  测试中...
                </div>
              )}
              {result.topMatches && result.topMatches.length > 0 && (
                <div
                  className='text-xs text-gray-500 truncate max-w-xs'
                  title={result.topMatches.join(' | ')}
                >
                  示例: {result.topMatches.join(' | ')}
                </div>
              )}
              <div className='mt-1'>{playStatus}</div>
            </div>
          )}
        </div>

        <div className='flex flex-col sm:flex-row items-stretch sm:items-center gap-2 mt-3 sm:mt-0 sm:ml-4'>
          {result?.results && result.results.length > 0 && (
            <button
              onClick={() => onViewResults(result.results)}
              className='px-3 py-2 sm:py-1 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors'
            >
              查看结果
            </button>
          )}
          {result?.results && result.results.length > 0 && (
            <button
              onClick={() => onOpenPlayTester(source)}
              className='px-3 py-2 sm:py-1 text-sm bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors whitespace-nowrap'
            >
              播放检测
            </button>
          )}

          <button
            onClick={() => onTestSingle(source.key)}
            disabled={result?.status === 'testing'}
            className={`px-3 py-2 sm:py-1 text-sm rounded-lg disabled:cursor-not-allowed transition-colors whitespace-nowrap ${
              source.disabled
                ? 'bg-orange-600 text-white hover:bg-orange-700 disabled:bg-gray-400'
                : 'bg-gray-600 text-white hover:bg-gray-700 disabled:bg-gray-400'
            }`}
          >
            {result?.status === 'testing'
              ? '测试中'
              : source.disabled
                ? '测试禁用源'
                : '单独测试'}
          </button>

          <button
            onClick={() => onToggleSource(source)}
            className={`px-3 py-2 sm:py-1 text-sm rounded-lg transition-colors ${
              source.disabled
                ? 'bg-green-600 hover:bg-green-700 text-white'
                : 'bg-red-600 hover:bg-red-700 text-white'
            }`}
          >
            {source.disabled ? '启用' : '禁用'}
          </button>
        </div>
      </div>

      {/* 移动端结果信息显示 */}
      {result && (
        <div className='mt-3 pt-3 border-t border-gray-200 dark:border-gray-700 md:hidden'>
          <div className='flex items-center justify-between text-sm'>
            <div className='text-gray-600 dark:text-gray-400'>
              {result.responseTime && `响应时间: ${result.responseTime}ms`}
            </div>
            {result.status === 'success' && (
              <div className='text-green-600 font-medium'>
                {typeof result.resultCount === 'number'
                  ? result.resultCount
                  : result.results.length}{' '}
                个结果
                {typeof result.matchRate === 'number' && (
                  <span className='ml-2 text-gray-500'>
                    (相关{Math.round((result.matchRate || 0) * 100)}%)
                  </span>
                )}
              </div>
            )}
            {result.status === 'error' && (
              <div className='text-red-600 font-medium'>请求失败</div>
            )}
            {result.status === 'timeout' && (
              <div className='text-yellow-600 font-medium'>请求超时</div>
            )}
            {result.status === 'testing' && (
              <div className='text-blue-600 font-medium'>测试中...</div>
            )}
          </div>
          {result.topMatches && result.topMatches.length > 0 && (
            <div
              className='text-xs text-gray-500 mt-1'
              title={result.topMatches.join(' | ')}
            >
              示例: {result.topMatches.slice(0, 2).join(', ')}
            </div>
          )}
          <div className='mt-1'>{playStatus}</div>
        </div>
      )}

      {result?.error && (
        <div className='mt-2 pt-2 text-sm text-red-600 dark:text-red-400 border-t border-red-200 dark:border-red-800'>
          <span className='font-medium'>错误:</span> {result.error}
        </div>
      )}
    </div>
  );
}
