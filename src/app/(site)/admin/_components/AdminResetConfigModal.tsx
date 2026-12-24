'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { buttonStyles } from './adminShared';

interface AdminResetConfigModalProps {
  isOpen: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function AdminResetConfigModal({
  isOpen,
  isSubmitting,
  onClose,
  onConfirm,
}: AdminResetConfigModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      className='fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4'
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        className='bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-2xl w-full'
        onClick={(e) => e.stopPropagation()}
      >
        <div className='p-6'>
          <div className='flex items-center justify-between mb-6'>
            <h3 className='text-xl font-semibold text-gray-900 dark:text-gray-100'>
              确认重置配置
            </h3>
            <button
              type='button'
              aria-label='关闭弹窗'
              onClick={onClose}
              disabled={isSubmitting}
              className='text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors disabled:opacity-50'
            >
              <svg
                className='w-6 h-6'
                fill='none'
                stroke='currentColor'
                viewBox='0 0 24 24'
              >
                <path
                  strokeLinecap='round'
                  strokeLinejoin='round'
                  strokeWidth={2}
                  d='M6 18L18 6M6 6l12 12'
                />
              </svg>
            </button>
          </div>

          <div className='mb-6'>
            <div className='bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-lg p-4 mb-4'>
              <div className='flex items-center space-x-2 mb-2'>
                <svg
                  className='w-5 h-5 text-yellow-600 dark:text-yellow-400'
                  fill='none'
                  stroke='currentColor'
                  viewBox='0 0 24 24'
                >
                  <path
                    strokeLinecap='round'
                    strokeLinejoin='round'
                    strokeWidth={2}
                    d='M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z'
                  />
                </svg>
                <span className='text-sm font-medium text-yellow-800 dark:text-yellow-300'>
                  ⚠️ 危险操作警告
                </span>
              </div>
              <p className='text-sm text-yellow-700 dark:text-yellow-400'>
                此操作将重置用户封禁和管理员设置、自定义视频源，站点配置将重置为默认值，是否继续？
              </p>
            </div>
          </div>

          <div className='flex justify-end space-x-3'>
            <button
              type='button'
              onClick={onClose}
              disabled={isSubmitting}
              className={`px-6 py-2.5 text-sm font-medium ${buttonStyles.secondary}`}
            >
              取消
            </button>
            <button
              type='button'
              onClick={onConfirm}
              disabled={isSubmitting}
              className={`px-6 py-2.5 text-sm font-medium ${
                isSubmitting ? buttonStyles.disabled : buttonStyles.danger
              }`}
            >
              {isSubmitting ? '重置中...' : '确认重置'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
