'use client';

import type { DragEndEvent } from '@dnd-kit/core';
import { arrayMove } from '@dnd-kit/sortable';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { AdminConfig } from '@/lib/admin.types';
import { clearCacheForUrl } from '@/lib/api-cache.client';

import {
  type BatchSourceAction,
  type ConfirmModalState,
  type DataSource,
  EMPTY_NEW_SOURCE,
  type ImportExportModalState,
  type ImportExportResult,
  type ValidationResultItem,
} from './types';
import { showError, useAlertModal, useLoadingState } from '../adminShared';

const CLOSED_CONFIRM_MODAL: ConfirmModalState = {
  isOpen: false,
  title: '',
  message: '',
  onConfirm: () => {
    // 默认空实现
  },
  onCancel: () => {
    // 默认空实现
  },
};

export function useVideoSourceConfig(
  config: AdminConfig | null,
  refreshConfig: () => Promise<void>,
) {
  const { alertModal, showAlert, hideAlert } = useAlertModal();
  const { isLoading, withLoading } = useLoadingState();

  const [sources, setSources] = useState<DataSource[]>(
    () => config?.SourceConfig ?? [],
  );
  const [prevConfig, setPrevConfig] = useState(config);
  const [showAddForm, setShowAddForm] = useState(false);
  const [orderChanged, setOrderChanged] = useState(false);
  const [newSource, setNewSource] = useState<DataSource>(EMPTY_NEW_SOURCE);

  // 批量操作相关状态
  const [selectedSources, setSelectedSources] = useState<Set<string>>(
    new Set(),
  );

  // 使用 useMemo 计算全选状态，避免每次渲染都重新计算
  const selectAll = useMemo(() => {
    return selectedSources.size === sources.length && selectedSources.size > 0;
  }, [selectedSources.size, sources.length]);

  // 导入导出模态框状态
  const [importExportModal, setImportExportModal] =
    useState<ImportExportModalState>({
      isOpen: false,
      mode: 'export',
    });

  // 确认弹窗状态
  const [confirmModal, setConfirmModal] =
    useState<ConfirmModalState>(CLOSED_CONFIRM_MODAL);

  // 有效性检测相关状态
  const [showValidationModal, setShowValidationModal] = useState(false);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [isValidating, setIsValidating] = useState(false);
  const [validationResults, setValidationResults] = useState<
    ValidationResultItem[]
  >([]);
  const eventSourceRef = useRef<EventSource | null>(null);
  const validationTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  // 配置更新时同步本地视频源列表并重置排序与多选状态
  if (prevConfig !== config) {
    setPrevConfig(config);
    if (config?.SourceConfig) {
      setSources(config.SourceConfig);
      setOrderChanged(false);
      setSelectedSources(new Set());
    }
  }

  // 卸载时清理未关闭的流式检测连接与定时器
  useEffect(() => {
    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (validationTimeoutRef.current) {
        clearTimeout(validationTimeoutRef.current);
        validationTimeoutRef.current = null;
      }
    };
  }, []);

  // 通用 API 请求（skipRefresh：批量导入等场景延后统一刷新，避免 N+1 次 /api/admin/config）
  const callSourceApi = async (
    body: Record<string, unknown>,
    skipRefresh = false,
  ) => {
    try {
      const resp = await fetch('/api/admin/source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body }),
      });

      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || `操作失败: ${resp.status}`);
      }

      // 检查响应头部或响应体中的配置变更标志
      const data = (await resp.json().catch(() => ({ ok: true }))) as {
        ok: boolean;
        configChanged?: boolean;
      };
      const configChangedHeader = resp.headers.get('X-Config-Changed');

      // 如果配置变更了，清除 /api/sources 的缓存
      if (configChangedHeader === 'true' || data.configChanged === true) {
        clearCacheForUrl('/api/sources');
      }

      // 成功后刷新配置
      if (!skipRefresh) {
        await refreshConfig();
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : '操作失败', showAlert);
      throw err;
    }
  };

  const handleToggleEnable = (key: string) => {
    const target = sources.find((s) => s.key === key);
    if (!target) return;
    const action = target.disabled ? 'enable' : 'disable';
    withLoading(`toggleSource_${key}`, () =>
      callSourceApi({ action, key }),
    ).catch(() => {
      console.error('操作失败', action, key);
    });
  };

  const handleDelete = (key: string) => {
    withLoading(`deleteSource_${key}`, () =>
      callSourceApi({ action: 'delete', key }),
    ).catch(() => {
      console.error('操作失败', 'delete', key);
    });
  };

  const handleAddSource = () => {
    if (!newSource.name || !newSource.key || !newSource.api) return;
    withLoading('addSource', async () => {
      await callSourceApi({
        action: 'add',
        key: newSource.key,
        name: newSource.name,
        api: newSource.api,
        detail: newSource.detail,
        adult: newSource.adult,
      });
      setNewSource({
        ...EMPTY_NEW_SOURCE,
        from: 'custom',
      });
      setShowAddForm(false);
    }).catch(() => {
      console.error('操作失败', 'add', newSource);
    });
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    let moved = false;
    setSources((prev) => {
      const oldIndex = prev.findIndex((s) => s.key === active.id);
      const newIndex = prev.findIndex((s) => s.key === over.id);
      if (oldIndex === -1 || newIndex === -1) return prev;
      moved = true;
      return arrayMove(prev, oldIndex, newIndex);
    });
    if (moved) {
      setOrderChanged(true);
    }
  };

  const handleSaveOrder = () => {
    const order = sources.map((s) => s.key);
    withLoading('saveSourceOrder', () =>
      callSourceApi({ action: 'sort', order }),
    )
      .then(() => {
        setOrderChanged(false);
      })
      .catch(() => {
        console.error('操作失败', 'sort', order);
      });
  };

  // 全选/取消全选
  const handleSelectAll = useCallback(
    (checked: boolean) => {
      if (checked) {
        setSelectedSources(new Set(sources.map((s) => s.key)));
      } else {
        setSelectedSources(new Set());
      }
    },
    [sources],
  );

  // 单个选择
  const handleSelectSource = useCallback((key: string, checked: boolean) => {
    setSelectedSources((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  }, []);

  // 批量操作
  const handleBatchOperation = async (action: BatchSourceAction) => {
    if (selectedSources.size === 0) {
      showAlert({
        type: 'warning',
        title: '请先选择要操作的视频源',
        message: '请选择至少一个视频源',
      });
      return;
    }

    const keys = Array.from(selectedSources);
    let confirmMessage = '';
    let actionName = '';

    switch (action) {
      case 'batch_enable':
        confirmMessage = `确定要启用选中的 ${keys.length} 个视频源吗？`;
        actionName = '批量启用';
        break;
      case 'batch_disable':
        confirmMessage = `确定要禁用选中的 ${keys.length} 个视频源吗？`;
        actionName = '批量禁用';
        break;
      case 'batch_delete':
        confirmMessage = `确定要删除选中的 ${keys.length} 个视频源吗？此操作不可恢复！`;
        actionName = '批量删除';
        break;
    }

    setConfirmModal({
      isOpen: true,
      title: '确认操作',
      message: confirmMessage,
      onConfirm: async () => {
        try {
          await withLoading(`batchSource_${action}`, () =>
            callSourceApi({ action, keys }),
          );
          showAlert({
            type: 'success',
            title: `${actionName}成功`,
            message: `${actionName}了 ${keys.length} 个视频源`,
            timer: 2000,
          });
          setSelectedSources(new Set());
        } catch (err) {
          showAlert({
            type: 'error',
            title: `${actionName}失败`,
            message: err instanceof Error ? err.message : '操作失败',
          });
        }
        setConfirmModal(CLOSED_CONFIRM_MODAL);
      },
      onCancel: () => {
        setConfirmModal(CLOSED_CONFIRM_MODAL);
      },
    });
  };

  // 有效性检测函数
  const handleValidateSources = async () => {
    if (!searchKeyword.trim()) {
      showAlert({
        type: 'warning',
        title: '请输入搜索关键词',
        message: '搜索关键词不能为空',
      });
      return;
    }

    await withLoading('validateSources', async () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (validationTimeoutRef.current) {
        clearTimeout(validationTimeoutRef.current);
        validationTimeoutRef.current = null;
      }

      setIsValidating(true);
      setShowValidationModal(false);

      // 初始化所有视频源为检测中状态
      setValidationResults(
        sources.map((source) => ({
          key: source.key,
          name: source.name,
          status: 'validating' as const,
          message: '检测中...',
          resultCount: 0,
        })),
      );

      try {
        const eventSource = new EventSource(
          `/api/admin/source/validate?q=${encodeURIComponent(
            searchKeyword.trim(),
          )}`,
        );
        eventSourceRef.current = eventSource;

        const finishValidation = () => {
          eventSource.close();
          if (eventSourceRef.current === eventSource) {
            eventSourceRef.current = null;
          }
          if (validationTimeoutRef.current) {
            clearTimeout(validationTimeoutRef.current);
            validationTimeoutRef.current = null;
          }
          setIsValidating(false);
        };

        eventSource.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data) as {
              type: string;
              source?: string;
              status?: 'valid' | 'no_results' | 'invalid';
            };

            switch (data.type) {
              case 'start':
                break;
              case 'source_result':
              case 'source_error': {
                const sourceKey = data.source || '';
                const status = data.status || 'invalid';
                const nextEntry: ValidationResultItem = {
                  key: sourceKey,
                  name:
                    sources.find((s) => s.key === sourceKey)?.name || sourceKey,
                  status,
                  message:
                    status === 'valid'
                      ? '搜索正常'
                      : status === 'no_results'
                        ? '无法搜索到结果'
                        : '连接失败',
                  resultCount: status === 'valid' ? 1 : 0,
                };
                setValidationResults((prev) =>
                  prev.some((r) => r.key === sourceKey)
                    ? prev.map((r) => (r.key === sourceKey ? nextEntry : r))
                    : [...prev, nextEntry],
                );
                break;
              }
              case 'complete':
                finishValidation();
                break;
            }
          } catch (error) {
            console.error('解析EventSource数据失败:', error);
          }
        };

        eventSource.onerror = (error) => {
          console.error('EventSource错误:', error);
          finishValidation();
          showAlert({
            type: 'error',
            title: '验证失败',
            message: '连接错误，请重试',
          });
        };

        // 设置超时，防止长时间等待
        validationTimeoutRef.current = setTimeout(() => {
          if (eventSource.readyState === EventSource.OPEN) {
            finishValidation();
            showAlert({
              type: 'warning',
              title: '验证超时',
              message: '检测超时，请重试',
            });
          }
        }, 60000);
      } catch (error) {
        setIsValidating(false);
        showAlert({
          type: 'error',
          title: '验证失败',
          message: error instanceof Error ? error.message : '未知错误',
        });
        throw error;
      }
    });
  };

  // 导出视频源
  const handleExportSources = () => {
    try {
      const sourcesToExport =
        selectedSources.size > 0
          ? sources.filter((s) => selectedSources.has(s.key))
          : sources;

      if (sourcesToExport.length === 0) {
        showAlert({
          type: 'warning',
          title: '没有可导出的视频源',
          message: '请先添加视频源或选择要导出的视频源',
        });
        return;
      }

      const exportData = sourcesToExport.map((source) => ({
        name: source.name,
        key: source.key,
        api: source.api,
        detail: source.detail || '',
        disabled: source.disabled || false,
        adult: Boolean(source.adult),
      }));

      const now = new Date();
      const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = `video_sources_${timestamp}.json`;

      const blob = new Blob([JSON.stringify(exportData, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      showAlert({
        type: 'success',
        title: '导出成功',
        message: `已导出 ${sourcesToExport.length} 个视频源到 ${filename}`,
        timer: 3000,
      });

      setImportExportModal({ isOpen: false, mode: 'export' });
    } catch (err) {
      showAlert({
        type: 'error',
        title: '导出失败',
        message: err instanceof Error ? err.message : '未知错误',
      });
    }
  };

  // 导入视频源
  const handleImportSources = async (
    file: File,
    onProgress?: (current: number, total: number) => void,
  ): Promise<ImportExportResult> => {
    try {
      const text = await file.text();
      const importData = JSON.parse(text) as unknown;

      if (!Array.isArray(importData)) {
        throw new Error('JSON 格式错误：应为数组格式');
      }

      const result: ImportExportResult = {
        success: 0,
        failed: 0,
        skipped: 0,
        details: [],
      };

      const total = importData.length;
      const seenKeys = new Set(sources.map((s) => s.key));

      for (let i = 0; i < importData.length; i++) {
        const item = importData[i] as Partial<DataSource>;

        if (onProgress) {
          onProgress(i + 1, total);
        }

        try {
          if (!item.name || !item.key || !item.api) {
            result.failed++;
            result.details.push({
              name: item.name || '未知',
              key: item.key || '未知',
              status: 'failed',
              reason: '缺少必要字段（name、key 或 api）',
            });
            continue;
          }

          if (seenKeys.has(item.key)) {
            result.skipped++;
            result.details.push({
              name: item.name,
              key: item.key,
              status: 'skipped',
              reason: '该 key 已存在，跳过导入',
            });
            continue;
          }

          // 跳过逐条刷新，循环结束后统一 refreshConfig
          await callSourceApi(
            {
              action: 'add',
              key: item.key,
              name: item.name,
              api: item.api,
              detail: item.detail || '',
              adult: Boolean(item.adult),
              disabled: Boolean(item.disabled),
            },
            true,
          );

          seenKeys.add(item.key);
          result.success++;
          result.details.push({
            name: item.name,
            key: item.key,
            status: 'success',
          });
        } catch (err) {
          result.failed++;
          result.details.push({
            name: item.name || '未知',
            key: item.key || '未知',
            status: 'failed',
            reason: err instanceof Error ? err.message : '导入失败',
          });
        }
      }

      setImportExportModal({
        isOpen: true,
        mode: 'result',
        result,
      });

      if (result.success > 0) {
        await refreshConfig();
      }
      return result;
    } catch (err) {
      showAlert({
        type: 'error',
        title: '导入失败',
        message: err instanceof Error ? err.message : '文件解析失败',
      });
      setImportExportModal({ isOpen: false, mode: 'import' });

      return {
        success: 0,
        failed: 0,
        skipped: 0,
        details: [],
      };
    }
  };

  return {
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
  };
}
