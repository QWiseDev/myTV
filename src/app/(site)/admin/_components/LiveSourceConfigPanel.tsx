'use client';

import {
  closestCenter,
  DndContext,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  restrictToParentElement,
  restrictToVerticalAxis,
} from '@dnd-kit/modifiers';
import {
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';

import type { AdminConfig } from '@/lib/admin.types';

import {
  AdminLoadingBanner,
  AlertModal,
  buttonStyles,
  useAlertModal,
} from './adminShared';
import { LiveProxyConfigCard } from './live-source-config/LiveProxyConfigCard';
import { LiveSourceForm } from './live-source-config/LiveSourceForm';
import { LiveSourceRow } from './live-source-config/LiveSourceRow';
import { useLiveSourceConfig } from './live-source-config/useLiveSourceConfig';

const LiveSourceConfig = ({
  config,
  refreshConfig,
}: {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
}) => {
  const { alertModal, showAlert, hideAlert } = useAlertModal();
  const {
    isLoading,
    liveSources,
    showAddForm,
    editingLiveSource,
    orderChanged,
    isRefreshing,
    proxyBase,
    proxyToken,
    newLiveSource,
    setNewLiveSource,
    setEditingLiveSource,
    handleProxyBaseChange,
    handleProxyTokenChange,
    handleSaveProxy,
    handleToggleEnable,
    handleDelete,
    handleSpeedTest,
    handleRefreshLiveSources,
    toggleAddForm,
    startEditLiveSource,
    handleAddLiveSource,
    handleEditLiveSource,
    handleCancelEdit,
    handleDragEnd,
    handleSaveOrder,
  } = useLiveSourceConfig({ config, refreshConfig, showAlert });

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 150,
        tolerance: 5,
      },
    }),
  );

  if (!config) {
    return <AdminLoadingBanner />;
  }

  return (
    <div className='space-y-6'>
      {/* 顶部标题与操作栏 */}
      <div className='flex items-center justify-between'>
        <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300'>
          直播源列表
        </h4>
        <div className='flex items-center space-x-2'>
          <button
            type='button'
            onClick={handleRefreshLiveSources}
            disabled={isRefreshing || isLoading('refreshLiveSources')}
            className={`px-3 py-1.5 text-sm font-medium flex items-center space-x-2 ${
              isRefreshing || isLoading('refreshLiveSources')
                ? 'bg-gray-400 dark:bg-gray-600 cursor-not-allowed text-white rounded-lg'
                : 'bg-blue-600 hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-700 text-white rounded-lg transition-colors'
            }`}
          >
            <span>
              {isRefreshing || isLoading('refreshLiveSources')
                ? '刷新中...'
                : '刷新直播源'}
            </span>
          </button>
          <button
            type='button'
            onClick={toggleAddForm}
            className={
              showAddForm ? buttonStyles.secondary : buttonStyles.success
            }
          >
            {showAddForm ? '取消' : '添加直播源'}
          </button>
        </div>
      </div>

      {/* 分片代理配置 */}
      <LiveProxyConfigCard
        proxyBase={proxyBase}
        proxyToken={proxyToken}
        isSaving={isLoading('setLiveProxy')}
        onProxyBaseChange={handleProxyBaseChange}
        onProxyTokenChange={handleProxyTokenChange}
        onSave={handleSaveProxy}
      />

      {showAddForm && (
        <LiveSourceForm
          mode='add'
          value={newLiveSource}
          isSubmitting={isLoading('addLiveSource')}
          onChange={(patch) =>
            setNewLiveSource((prev) => ({ ...prev, ...patch }))
          }
          onSubmit={handleAddLiveSource}
        />
      )}

      {editingLiveSource && (
        <LiveSourceForm
          mode='edit'
          value={editingLiveSource}
          isSubmitting={isLoading('editLiveSource')}
          onChange={(patch) =>
            setEditingLiveSource((prev) =>
              prev ? { ...prev, ...patch } : null,
            )
          }
          onSubmit={handleEditLiveSource}
          onCancel={handleCancelEdit}
        />
      )}

      {/* 直播源表格 */}
      <div
        className='border border-gray-200 dark:border-gray-700 rounded-lg max-h-[28rem] overflow-y-auto overflow-x-auto relative'
        data-table='live-source-list'
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
          autoScroll={false}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        >
          <SortableContext
            items={liveSources.map((s) => s.key)}
            strategy={verticalListSortingStrategy}
          >
            <table className='min-w-full divide-y divide-gray-200 dark:divide-gray-700'>
              <thead className='bg-gray-50 dark:bg-gray-900 sticky top-0 z-10'>
                <tr>
                  <th className='w-8' />
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    名称
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    Key
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    M3U 地址
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    节目单地址
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    自定义 UA
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    频道数
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    状态
                  </th>
                  <th className='px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    操作
                  </th>
                </tr>
              </thead>
              <tbody className='divide-y divide-gray-200 dark:divide-gray-700'>
                {liveSources.map((liveSource) => (
                  <LiveSourceRow
                    key={liveSource.key}
                    liveSource={liveSource}
                    isSpeedTesting={isLoading(`speedtest_${liveSource.key}`)}
                    isToggling={isLoading(`toggleLiveSource_${liveSource.key}`)}
                    isEditing={isLoading('editLiveSource')}
                    isDeleting={isLoading(`deleteLiveSource_${liveSource.key}`)}
                    onSpeedTest={handleSpeedTest}
                    onToggleEnable={handleToggleEnable}
                    onEdit={startEditLiveSource}
                    onDelete={handleDelete}
                  />
                ))}
              </tbody>
            </table>
          </SortableContext>
        </DndContext>
      </div>

      {/* 保存排序按钮 */}
      {orderChanged && (
        <div className='flex justify-end'>
          <button
            type='button'
            onClick={handleSaveOrder}
            disabled={isLoading('saveLiveSourceOrder')}
            className={`px-3 py-1.5 text-sm ${
              isLoading('saveLiveSourceOrder')
                ? buttonStyles.disabled
                : buttonStyles.primary
            }`}
          >
            {isLoading('saveLiveSourceOrder') ? '保存中...' : '保存排序'}
          </button>
        </div>
      )}

      <AlertModal
        isOpen={alertModal.isOpen}
        onClose={hideAlert}
        type={alertModal.type}
        title={alertModal.title}
        message={alertModal.message}
        timer={alertModal.timer}
        showConfirm={alertModal.showConfirm}
      />
    </div>
  );
};

export default LiveSourceConfig;
