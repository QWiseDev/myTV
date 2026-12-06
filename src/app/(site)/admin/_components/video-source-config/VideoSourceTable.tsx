'use client';

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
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
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import type { CSSProperties } from 'react';

import {
  type DataSource,
  getValidationStatusBadge,
  type ValidationBadgeInfo,
  type ValidationResultItem,
} from './types';
import { buttonStyles } from '../adminShared';

interface SortableSourceRowProps {
  source: DataSource;
  selected: boolean;
  validationBadge: ValidationBadgeInfo | null;
  toggling: boolean;
  deleting: boolean;
  onSelect: (key: string, checked: boolean) => void;
  onToggleEnable: (key: string) => void;
  onDelete: (key: string) => void;
}

function SortableSourceRow({
  source,
  selected,
  validationBadge,
  toggling,
  deleting,
  onSelect,
  onToggleEnable,
  onDelete,
}: SortableSourceRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: source.key });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <tr
      ref={setNodeRef}
      style={style}
      className='hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors select-none'
    >
      <td
        className='px-2 py-4 cursor-grab text-gray-400'
        style={{ touchAction: 'none' }}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={16} />
      </td>
      <td className='px-2 py-4 text-center'>
        <input
          type='checkbox'
          checked={selected}
          onChange={(e) => onSelect(source.key, e.target.checked)}
          className='w-4 h-4 text-blue-600 bg-gray-100 border-gray-300 rounded focus:ring-blue-500 dark:focus:ring-blue-600 dark:ring-offset-gray-800 focus:ring-2 dark:bg-gray-700 dark:border-gray-600'
        />
      </td>
      <td className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100'>
        {source.name}
        {source.adult && (
          <span className='ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-xs bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300'>
            成人
          </span>
        )}
      </td>
      <td className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100'>
        {source.key}
      </td>
      <td
        className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 max-w-[12rem] truncate'
        title={source.api}
      >
        {source.api}
      </td>
      <td
        className='px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100 max-w-[8rem] truncate'
        title={source.detail || '-'}
      >
        {source.detail || '-'}
      </td>
      <td className='px-6 py-4 whitespace-nowrap max-w-[1rem]'>
        <span
          className={`px-2 py-1 text-xs rounded-full ${
            !source.disabled
              ? 'bg-green-100 dark:bg-green-900/20 text-green-800 dark:text-green-300'
              : 'bg-red-100 dark:bg-red-900/20 text-red-800 dark:text-red-300'
          }`}
        >
          {!source.disabled ? '启用中' : '已禁用'}
        </span>
      </td>
      <td className='px-6 py-4 whitespace-nowrap max-w-[1rem]'>
        {validationBadge ? (
          <span
            className={`px-2 py-1 text-xs rounded-full ${validationBadge.className}`}
            title={validationBadge.message}
          >
            {validationBadge.icon} {validationBadge.text}
          </span>
        ) : (
          <span className='px-2 py-1 text-xs rounded-full bg-gray-100 dark:bg-gray-900/20 text-gray-600 dark:text-gray-400'>
            未检测
          </span>
        )}
      </td>
      <td className='px-6 py-4 whitespace-nowrap text-right text-sm font-medium space-x-2'>
        <button
          onClick={() => onToggleEnable(source.key)}
          disabled={toggling}
          className={`inline-flex items-center px-3 py-1.5 rounded-full text-xs font-medium ${
            !source.disabled
              ? buttonStyles.roundedDanger
              : buttonStyles.roundedSuccess
          } transition-colors ${
            toggling ? 'opacity-50 cursor-not-allowed' : ''
          }`}
        >
          {!source.disabled ? '禁用' : '启用'}
        </button>
        {source.from !== 'config' && (
          <button
            onClick={() => onDelete(source.key)}
            disabled={deleting}
            className={`${buttonStyles.roundedSecondary} ${
              deleting ? 'opacity-50 cursor-not-allowed' : ''
            }`}
          >
            删除
          </button>
        )}
      </td>
    </tr>
  );
}

interface VideoSourceTableProps {
  sources: DataSource[];
  selectedSources: Set<string>;
  selectAll: boolean;
  orderChanged: boolean;
  validationResults: ValidationResultItem[];
  isLoading: (key: string) => boolean;
  onSelectAll: (checked: boolean) => void;
  onSelectSource: (key: string, checked: boolean) => void;
  onToggleEnable: (key: string) => void;
  onDelete: (key: string) => void;
  onDragEnd: (event: DragEndEvent) => void;
  onSaveOrder: () => void;
}

export function VideoSourceTable({
  sources,
  selectedSources,
  selectAll,
  orderChanged,
  validationResults,
  isLoading,
  onSelectAll,
  onSelectSource,
  onToggleEnable,
  onDelete,
  onDragEnd,
  onSaveOrder,
}: VideoSourceTableProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5, // 轻微位移即可触发
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 150, // 长按 150ms 后触发，避免与滚动冲突
        tolerance: 5,
      },
    }),
  );

  return (
    <>
      <div
        className='border border-gray-200 dark:border-gray-700 rounded-lg max-h-[28rem] overflow-y-auto overflow-x-auto relative'
        data-table='source-list'
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
          autoScroll={false}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        >
          <SortableContext
            items={sources.map((s) => s.key)}
            strategy={verticalListSortingStrategy}
          >
            <table className='min-w-full divide-y divide-gray-200 dark:divide-gray-700'>
              <thead className='bg-gray-50 dark:bg-gray-900 sticky top-0 z-10'>
                <tr>
                  <th className='w-8' />
                  <th className='w-12 px-2 py-3 text-center'>
                    <input
                      type='checkbox'
                      checked={selectAll}
                      onChange={(e) => onSelectAll(e.target.checked)}
                      className='w-4 h-4 text-blue-600 bg-gray-100 border-gray-300 rounded focus:ring-blue-500 dark:focus:ring-blue-600 dark:ring-offset-gray-800 focus:ring-2 dark:bg-gray-700 dark:border-gray-600'
                    />
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    名称
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    Key
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    API 地址
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    Detail 地址
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    状态
                  </th>
                  <th className='px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    有效性
                  </th>
                  <th className='px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider'>
                    操作
                  </th>
                </tr>
              </thead>
              <tbody className='divide-y divide-gray-200 dark:divide-gray-700'>
                {sources.map((source) => (
                  <SortableSourceRow
                    key={source.key}
                    source={source}
                    selected={selectedSources.has(source.key)}
                    validationBadge={getValidationStatusBadge(
                      validationResults,
                      source.key,
                    )}
                    toggling={isLoading(`toggleSource_${source.key}`)}
                    deleting={isLoading(`deleteSource_${source.key}`)}
                    onSelect={onSelectSource}
                    onToggleEnable={onToggleEnable}
                    onDelete={onDelete}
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
            onClick={onSaveOrder}
            disabled={isLoading('saveSourceOrder')}
            className={`px-3 py-1.5 text-sm ${
              isLoading('saveSourceOrder')
                ? buttonStyles.disabled
                : buttonStyles.primary
            }`}
          >
            {isLoading('saveSourceOrder') ? '保存中...' : '保存排序'}
          </button>
        </div>
      )}
    </>
  );
}
