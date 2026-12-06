'use client';

import type { AdminConfig } from '@/lib/admin.types';

import { AddVideoSourceForm } from './video-source-config/AddVideoSourceForm';
import { useVideoSourceConfig } from './video-source-config/useVideoSourceConfig';
import { VideoSourceModals } from './video-source-config/VideoSourceModals';
import { VideoSourceTable } from './video-source-config/VideoSourceTable';
import { VideoSourceToolbar } from './video-source-config/VideoSourceToolbar';

interface VideoSourceConfigProps {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
}

const VideoSourceConfig = ({
  config,
  refreshConfig,
}: VideoSourceConfigProps) => {
  const {
    alertModal,
    hideAlert,
    isLoading,
    sources,
    showAddForm,
    setShowAddForm,
    orderChanged,
    newSource,
    setNewSource,
    selectedSources,
    selectAll,
    importExportModal,
    setImportExportModal,
    confirmModal,
    showValidationModal,
    setShowValidationModal,
    searchKeyword,
    setSearchKeyword,
    isValidating,
    validationResults,
    handleToggleEnable,
    handleDelete,
    handleAddSource,
    handleDragEnd,
    handleSaveOrder,
    handleSelectAll,
    handleSelectSource,
    handleBatchOperation,
    handleValidateSources,
    handleExportSources,
    handleImportSources,
  } = useVideoSourceConfig(config, refreshConfig);

  if (!config) {
    return (
      <div className='flex justify-center items-center py-8'>
        <div className='flex items-center gap-3 px-6 py-3 bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-900/20 dark:to-indigo-900/20 rounded-xl border border-blue-200/50 dark:border-blue-700/50 shadow-md'>
          <div className='animate-spin rounded-full h-5 w-5 border-2 border-blue-300 border-t-blue-600 dark:border-blue-700 dark:border-t-blue-400'></div>
          <span className='text-sm font-medium text-gray-700 dark:text-gray-300'>
            加载配置中...
          </span>
        </div>
      </div>
    );
  }

  const isBatchBusy =
    isLoading('batchSource_batch_enable') ||
    isLoading('batchSource_batch_disable') ||
    isLoading('batchSource_batch_delete');

  return (
    <div className='space-y-6'>
      <VideoSourceToolbar
        selectedCount={selectedSources.size}
        isValidating={isValidating}
        showAddForm={showAddForm}
        isLoading={isLoading}
        onBatchOperation={handleBatchOperation}
        onOpenImport={() =>
          setImportExportModal({ isOpen: true, mode: 'import' })
        }
        onOpenExport={() =>
          setImportExportModal({ isOpen: true, mode: 'export' })
        }
        onOpenValidation={() => setShowValidationModal(true)}
        onToggleAddForm={() => setShowAddForm((prev) => !prev)}
      />

      {showAddForm && (
        <AddVideoSourceForm
          newSource={newSource}
          setNewSource={setNewSource}
          onSubmit={handleAddSource}
          submitting={isLoading('addSource')}
        />
      )}

      <VideoSourceTable
        sources={sources}
        selectedSources={selectedSources}
        selectAll={selectAll}
        orderChanged={orderChanged}
        validationResults={validationResults}
        isLoading={isLoading}
        onSelectAll={handleSelectAll}
        onSelectSource={handleSelectSource}
        onToggleEnable={handleToggleEnable}
        onDelete={handleDelete}
        onDragEnd={handleDragEnd}
        onSaveOrder={handleSaveOrder}
      />

      <VideoSourceModals
        showValidationModal={showValidationModal}
        searchKeyword={searchKeyword}
        onSearchKeywordChange={setSearchKeyword}
        onCloseValidationModal={() => setShowValidationModal(false)}
        onStartValidation={handleValidateSources}
        confirmModal={confirmModal}
        isBatchBusy={isBatchBusy}
        importExportModal={importExportModal}
        onCloseImportExportModal={() =>
          setImportExportModal({ isOpen: false, mode: 'import' })
        }
        onImport={handleImportSources}
        onExport={handleExportSources}
        alertModal={alertModal}
        onCloseAlert={hideAlert}
      />
    </div>
  );
};

export type { VideoSourceConfigProps };
export default VideoSourceConfig;
