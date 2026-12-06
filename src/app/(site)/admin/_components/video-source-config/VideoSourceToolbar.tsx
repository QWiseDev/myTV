'use client';

import { Download, Upload } from 'lucide-react';

import type { BatchSourceAction } from './types';
import { buttonStyles } from '../adminShared';

interface VideoSourceToolbarProps {
  selectedCount: number;
  isValidating: boolean;
  showAddForm: boolean;
  isLoading: (key: string) => boolean;
  onBatchOperation: (action: BatchSourceAction) => void;
  onOpenImport: () => void;
  onOpenExport: () => void;
  onOpenValidation: () => void;
  onToggleAddForm: () => void;
}

export function VideoSourceToolbar({
  selectedCount,
  isValidating,
  showAddForm,
  isLoading,
  onBatchOperation,
  onOpenImport,
  onOpenExport,
  onOpenValidation,
  onToggleAddForm,
}: VideoSourceToolbarProps) {
  return (
    <div className='flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4'>
      <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300'>
        视频源列表
      </h4>
      <div className='flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-2'>
        {/* 批量操作按钮 - 移动端显示在下一行，PC端显示在左侧 */}
        {selectedCount > 0 && (
          <>
            <div className='flex flex-wrap items-center gap-3 order-2 sm:order-1'>
              <span className='text-sm text-gray-600 dark:text-gray-400'>
                <span className='sm:hidden'>已选 {selectedCount}</span>
                <span className='hidden sm:inline'>
                  已选择 {selectedCount} 个视频源
                </span>
              </span>
              <button
                onClick={() => onBatchOperation('batch_enable')}
                disabled={isLoading('batchSource_batch_enable')}
                className={`px-3 py-1 text-sm ${
                  isLoading('batchSource_batch_enable')
                    ? buttonStyles.disabled
                    : buttonStyles.success
                }`}
              >
                {isLoading('batchSource_batch_enable')
                  ? '启用中...'
                  : '批量启用'}
              </button>
              <button
                onClick={() => onBatchOperation('batch_disable')}
                disabled={isLoading('batchSource_batch_disable')}
                className={`px-3 py-1 text-sm ${
                  isLoading('batchSource_batch_disable')
                    ? buttonStyles.disabled
                    : buttonStyles.warning
                }`}
              >
                {isLoading('batchSource_batch_disable')
                  ? '禁用中...'
                  : '批量禁用'}
              </button>
              <button
                onClick={() => onBatchOperation('batch_delete')}
                disabled={isLoading('batchSource_batch_delete')}
                className={`px-3 py-1 text-sm ${
                  isLoading('batchSource_batch_delete')
                    ? buttonStyles.disabled
                    : buttonStyles.danger
                }`}
              >
                {isLoading('batchSource_batch_delete')
                  ? '删除中...'
                  : '批量删除'}
              </button>
            </div>
            <div className='hidden sm:block w-px h-6 bg-gray-300 dark:bg-gray-600 order-2'></div>
          </>
        )}
        <div className='flex items-center gap-2 order-1 sm:order-2'>
          <button
            onClick={onOpenImport}
            className='px-3 py-1 text-sm rounded-lg transition-colors flex items-center space-x-1 bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-700 hover:to-cyan-600 text-white'
            title='从 JSON 文件导入视频源'
          >
            <Upload className='w-4 h-4' />
            <span className='hidden sm:inline'>导入视频源</span>
            <span className='sm:hidden'>导入</span>
          </button>
          <button
            onClick={onOpenExport}
            className='px-3 py-1 text-sm rounded-lg transition-colors flex items-center space-x-1 bg-gradient-to-r from-green-600 to-emerald-500 hover:from-green-700 hover:to-emerald-600 text-white'
            title={
              selectedCount > 0
                ? `导出选中的 ${selectedCount} 个视频源`
                : '导出所有视频源'
            }
          >
            <Download className='w-4 h-4' />
            <span className='hidden sm:inline'>
              {selectedCount > 0 ? `导出已选(${selectedCount})` : '导出视频源'}
            </span>
            <span className='sm:hidden'>导出</span>
          </button>
          <button
            onClick={onOpenValidation}
            disabled={isValidating}
            className={`px-3 py-1 text-sm rounded-lg transition-colors flex items-center space-x-1 ${
              isValidating ? buttonStyles.disabled : buttonStyles.primary
            }`}
          >
            {isValidating ? (
              <>
                <div className='w-3 h-3 border border-white border-t-transparent rounded-full animate-spin'></div>
                <span>检测中...</span>
              </>
            ) : (
              '有效性检测'
            )}
          </button>
          <button
            onClick={onToggleAddForm}
            className={
              showAddForm ? buttonStyles.secondary : buttonStyles.success
            }
          >
            {showAddForm ? '取消' : '添加视频源'}
          </button>
        </div>
      </div>
    </div>
  );
}
