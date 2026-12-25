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
import { Plus } from 'lucide-react';

import type { AdminConfig } from '@/lib/admin.types';
import { MAX_HERO_BANNERS } from '@/lib/hero-banner';

import { HERO_SLIDE_TOTAL } from '@/components/hero-carousel/types';

import {
  AdminLoadingBanner,
  AlertModal,
  buttonStyles,
  useAlertModal,
} from './adminShared';
import { HeroBannerForm } from './hero-banner-config/HeroBannerForm';
import { HeroBannerRow } from './hero-banner-config/HeroBannerRow';
import { useHeroBannerActions } from './hero-banner-config/useHeroBannerActions';

const HeroBannerConfigPanel = ({
  config,
  refreshConfig,
}: {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
}) => {
  const { alertModal, showAlert, hideAlert } = useAlertModal();
  const {
    isLoading,
    banners,
    activeSlotById,
    enabledCount,
    showForm,
    editingId,
    form,
    setForm,
    orderChanged,
    searchQuery,
    setSearchQuery,
    searchResults,
    searching,
    searchHint,
    fetchingHeroMedia,
    resetFormState,
    openAddForm,
    openEditForm,
    handleSubmitForm,
    handleToggleEnable,
    handleDelete,
    handleDragEnd,
    handleSaveOrder,
    handleResetOrder,
    handleQuickSearch,
    handleAutoFetchBackdrop,
    applyCandidate,
  } = useHeroBannerActions({ config, refreshConfig, showAlert });

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 5 },
    }),
  );

  if (!config) {
    return <AdminLoadingBanner />;
  }

  return (
    <div className='space-y-5'>
      {/* 顶部规则说明与添加按钮 */}
      <div className='flex flex-col sm:flex-row sm:items-center justify-between gap-3'>
        <div className='space-y-1'>
          <div className='flex items-center gap-2'>
            <h4 className='text-sm font-medium text-gray-800 dark:text-gray-200'>
              首页自定义 Banner（已启用 {enabledCount} / 共 {banners.length}{' '}
              条）
            </h4>
          </div>
          <p className='text-xs text-gray-500 dark:text-gray-400'>
            首页轮播共 {HERO_SLIDE_TOTAL}{' '}
            帧：这里启用的条目按排序优先放在最前面，剩余槽位仍按原有规则（继续观看
            + 热门剧集/综艺/电影或访客精选）自动补齐。拖拽左侧手柄可调整顺序。
          </p>
        </div>
        <button
          type='button'
          onClick={openAddForm}
          disabled={!showForm && banners.length >= MAX_HERO_BANNERS}
          className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-sm rounded-lg transition-colors shrink-0 ${
            showForm && !editingId
              ? buttonStyles.secondary
              : !showForm && banners.length >= MAX_HERO_BANNERS
                ? buttonStyles.disabled
                : buttonStyles.success
          }`}
        >
          <Plus size={15} />
          {showForm && !editingId ? '收起表单' : '添加 Banner'}
        </button>
      </div>

      {/* 添加 / 编辑表单 */}
      {showForm && (
        <HeroBannerForm
          editingId={editingId}
          form={form}
          setForm={setForm}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          searchResults={searchResults}
          searching={searching}
          searchHint={searchHint}
          fetchingHeroMedia={fetchingHeroMedia}
          isSubmitting={isLoading(
            editingId ? `updateBanner_${editingId}` : 'addBanner',
          )}
          onQuickSearch={() => void handleQuickSearch()}
          onApplyCandidate={applyCandidate}
          onAutoFetchBackdrop={() => void handleAutoFetchBackdrop()}
          onSubmit={handleSubmitForm}
          onCancel={resetFormState}
        />
      )}

      {/* Banner 列表 */}
      {banners.length === 0 ? (
        <div className='rounded-lg border border-dashed border-gray-300 dark:border-gray-700 py-8 text-center text-sm text-gray-500 dark:text-gray-400'>
          暂未配置自定义
          Banner，首页当前完全按原有规则自动生成。点击右上角「添加
          Banner」即可优先置顶指定影片。
        </div>
      ) : (
        <div className='border border-gray-200 dark:border-gray-700 rounded-lg max-h-[28rem] overflow-y-auto overflow-x-auto relative'>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
            autoScroll={false}
            modifiers={[restrictToVerticalAxis, restrictToParentElement]}
          >
            <SortableContext
              items={banners.map((b) => b.id)}
              strategy={verticalListSortingStrategy}
            >
              <table className='min-w-full divide-y divide-gray-200 dark:divide-gray-700'>
                <thead className='bg-gray-50 dark:bg-gray-900 sticky top-0 z-10'>
                  <tr>
                    <th className='w-8' />
                    <th className='px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                      Banner 内容
                    </th>
                    <th className='px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                      展示位置
                    </th>
                    <th className='px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody className='divide-y divide-gray-200 dark:divide-gray-700'>
                  {banners.map((banner) => (
                    <HeroBannerRow
                      key={banner.id}
                      banner={banner}
                      slot={activeSlotById.get(banner.id)}
                      isToggling={isLoading(`toggleBanner_${banner.id}`)}
                      isDeleting={isLoading(`deleteBanner_${banner.id}`)}
                      onEdit={openEditForm}
                      onToggleEnable={handleToggleEnable}
                      onDelete={handleDelete}
                    />
                  ))}
                </tbody>
              </table>
            </SortableContext>
          </DndContext>
        </div>
      )}

      {/* 保存排序按钮 */}
      {orderChanged && (
        <div className='flex justify-end gap-2'>
          <button
            type='button'
            onClick={handleResetOrder}
            className={`px-3 py-1.5 text-sm ${buttonStyles.secondary}`}
          >
            撤销排序
          </button>
          <button
            type='button'
            onClick={handleSaveOrder}
            disabled={isLoading('saveBannerOrder')}
            className={`px-3 py-1.5 text-sm ${
              isLoading('saveBannerOrder')
                ? buttonStyles.disabled
                : buttonStyles.primary
            }`}
          >
            {isLoading('saveBannerOrder') ? '保存中...' : '保存排序'}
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

export default HeroBannerConfigPanel;
