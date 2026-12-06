'use client';

import { createPortal } from 'react-dom';

import ImportExportModal from '@/components/ImportExportModal';

import type {
  ConfirmModalState,
  ImportExportModalState,
  ImportExportResult,
} from './types';
import { AlertModal, type AlertModalState, buttonStyles } from '../adminShared';

interface VideoSourceModalsProps {
  showValidationModal: boolean;
  searchKeyword: string;
  onSearchKeywordChange: (value: string) => void;
  onCloseValidationModal: () => void;
  onStartValidation: () => void;
  confirmModal: ConfirmModalState;
  isBatchBusy: boolean;
  importExportModal: ImportExportModalState;
  onCloseImportExportModal: () => void;
  onImport: (
    file: File,
    onProgress?: (current: number, total: number) => void,
  ) => Promise<ImportExportResult>;
  onExport: () => void;
  alertModal: AlertModalState;
  onCloseAlert: () => void;
}

export function VideoSourceModals({
  showValidationModal,
  searchKeyword,
  onSearchKeywordChange,
  onCloseValidationModal,
  onStartValidation,
  confirmModal,
  isBatchBusy,
  importExportModal,
  onCloseImportExportModal,
  onImport,
  onExport,
  alertModal,
  onCloseAlert,
}: VideoSourceModalsProps) {
  return (
    <>
      {/* 有效性检测弹窗 */}
      {showValidationModal &&
        createPortal(
          <div
            className='fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50'
            onClick={onCloseValidationModal}
          >
            <div
              className='bg-white dark:bg-gray-800 rounded-lg p-6 w-full max-w-md mx-4'
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className='text-lg font-medium text-gray-900 dark:text-gray-100 mb-4'>
                视频源有效性检测
              </h3>
              <p className='text-sm text-gray-600 dark:text-gray-400 mb-4'>
                请输入检测用的搜索关键词
              </p>
              <div className='space-y-4'>
                <input
                  type='text'
                  placeholder='请输入搜索关键词'
                  value={searchKeyword}
                  onChange={(e) => onSearchKeywordChange(e.target.value)}
                  className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onStartValidation();
                  }}
                />
                <div className='flex justify-end space-x-3'>
                  <button
                    onClick={onCloseValidationModal}
                    className='px-4 py-2 text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 transition-colors'
                  >
                    取消
                  </button>
                  <button
                    onClick={onStartValidation}
                    disabled={!searchKeyword.trim()}
                    className={`px-4 py-2 ${
                      !searchKeyword.trim()
                        ? buttonStyles.disabled
                        : buttonStyles.primary
                    }`}
                  >
                    开始检测
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* 通用弹窗组件 */}
      <AlertModal
        isOpen={alertModal.isOpen}
        onClose={onCloseAlert}
        type={alertModal.type}
        title={alertModal.title}
        message={alertModal.message}
        timer={alertModal.timer}
        showConfirm={alertModal.showConfirm}
      />

      {/* 批量操作确认弹窗 */}
      {confirmModal.isOpen &&
        createPortal(
          <div
            className='fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4'
            onClick={confirmModal.onCancel}
          >
            <div
              className='bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-md w-full'
              onClick={(e) => e.stopPropagation()}
            >
              <div className='p-6'>
                <div className='flex items-center justify-between mb-4'>
                  <h3 className='text-lg font-semibold text-gray-900 dark:text-gray-100'>
                    {confirmModal.title}
                  </h3>
                  <button
                    onClick={confirmModal.onCancel}
                    className='text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors'
                  >
                    <svg
                      className='w-5 h-5'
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
                  <p className='text-sm text-gray-600 dark:text-gray-400'>
                    {confirmModal.message}
                  </p>
                </div>

                <div className='flex justify-end space-x-3'>
                  <button
                    onClick={confirmModal.onCancel}
                    className={`px-4 py-2 text-sm font-medium ${buttonStyles.secondary}`}
                  >
                    取消
                  </button>
                  <button
                    onClick={confirmModal.onConfirm}
                    disabled={isBatchBusy}
                    className={`px-4 py-2 text-sm font-medium ${
                      isBatchBusy ? buttonStyles.disabled : buttonStyles.primary
                    }`}
                  >
                    {isBatchBusy ? '操作中...' : '确认'}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* 导入导出模态框 */}
      <ImportExportModal
        isOpen={importExportModal.isOpen}
        mode={importExportModal.mode}
        onClose={onCloseImportExportModal}
        onImport={onImport}
        onExport={onExport}
        result={importExportModal.result}
      />
    </>
  );
}
