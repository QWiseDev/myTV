'use client';

import type { DragEndEvent } from '@dnd-kit/core';
import { arrayMove } from '@dnd-kit/sortable';
import { useEffect, useRef, useState } from 'react';

import type { AdminConfig } from '@/lib/admin.types';

import {
  EMPTY_LIVE_SOURCE,
  type LiveDataSource,
  trimLiveSourceFields,
} from './types';
import {
  type AlertModalState,
  showError,
  showSuccess,
  useLoadingState,
} from '../adminShared';

interface UseLiveSourceConfigOptions {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
  showAlert: (config: Omit<AlertModalState, 'isOpen'>) => void;
}

export function useLiveSourceConfig({
  config,
  refreshConfig,
  showAlert,
}: UseLiveSourceConfigOptions) {
  const { isLoading, withLoading } = useLoadingState();
  const [liveSources, setLiveSources] = useState<LiveDataSource[]>(
    () => config?.LiveConfig ?? [],
  );
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingLiveSource, setEditingLiveSource] =
    useState<LiveDataSource | null>(null);
  const [orderChanged, setOrderChanged] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [proxyBase, setProxyBase] = useState(
    () => config?.LiveProxyConfig?.baseUrl || '',
  );
  const [proxyToken, setProxyToken] = useState(
    () => config?.LiveProxyConfig?.token || '',
  );
  const [prevConfig, setPrevConfig] = useState(config);
  const [newLiveSource, setNewLiveSource] =
    useState<LiveDataSource>(EMPTY_LIVE_SOURCE);

  const isMountedRef = useRef(true);
  const proxyDirtyRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  if (prevConfig !== config) {
    setPrevConfig(config);
    if (config?.LiveConfig) {
      setLiveSources(config.LiveConfig);
      setOrderChanged(false);
    }
    setProxyBase(config?.LiveProxyConfig?.baseUrl || '');
    setProxyToken(config?.LiveProxyConfig?.token || '');
  }

  // 拉取当前生效的分片代理（后台配置优先，环境变量回退）用于预填展示
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/admin/live', { signal: controller.signal })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((data) => {
        if (
          controller.signal.aborted ||
          !isMountedRef.current ||
          proxyDirtyRef.current
        ) {
          return;
        }
        if (data && typeof data.baseUrl === 'string') {
          setProxyBase((prev) => prev || data.baseUrl);
          setProxyToken((prev) => prev || data.token || '');
        }
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, []);

  const handleProxyBaseChange = (value: string) => {
    proxyDirtyRef.current = true;
    setProxyBase(value);
  };

  const handleProxyTokenChange = (value: string) => {
    proxyDirtyRef.current = true;
    setProxyToken(value);
  };

  const callLiveSourceApi = async (body: Record<string, unknown>) => {
    try {
      const resp = await fetch('/api/admin/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body }),
      });

      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || `操作失败: ${resp.status}`);
      }

      await refreshConfig();
    } catch (err) {
      if (isMountedRef.current) {
        showError(err instanceof Error ? err.message : '操作失败', showAlert);
      }
      throw err;
    }
  };

  const handleSaveProxy = () => {
    const trimmedBase = proxyBase.trim();
    const trimmedToken = proxyToken.trim();
    withLoading('setLiveProxy', async () => {
      await callLiveSourceApi({
        action: 'setproxy',
        proxyBaseUrl: trimmedBase,
        proxyToken: trimmedToken,
      });
      if (!isMountedRef.current) return;
      proxyDirtyRef.current = false;
      showSuccess('代理配置已保存', showAlert);
    }).catch(() => undefined);
  };

  const handleToggleEnable = (key: string) => {
    const target = liveSources.find((s) => s.key === key);
    if (!target) return;
    const action = target.disabled ? 'enable' : 'disable';
    withLoading(`toggleLiveSource_${key}`, () =>
      callLiveSourceApi({ action, key }),
    ).catch(() => undefined);
  };

  const handleDelete = (key: string) => {
    withLoading(`deleteLiveSource_${key}`, async () => {
      await callLiveSourceApi({ action: 'delete', key });
      if (isMountedRef.current) {
        setEditingLiveSource((prev) => (prev?.key === key ? null : prev));
      }
    }).catch(() => undefined);
  };

  const handleSpeedTest = (key: string, name: string) => {
    withLoading(`speedtest_${key}`, async () => {
      const resp = await fetch('/api/admin/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'speedtest', key }),
      });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || `测速失败: ${resp.status}`);
      }
      const data = await resp.json();
      const s = data.summary as {
        total: number;
        kept: number;
        deadRemoved: number;
        slowRemoved: number;
        avgKBps: number;
      };
      if (isMountedRef.current) {
        showAlert({
          type: 'success',
          title: `${name} 测速完成`,
          message: `共 ${s.total} 个频道：保留 ${s.kept} 个（均速 ${s.avgKBps} KB/s），剔除死链 ${s.deadRemoved} 个、慢源 ${s.slowRemoved} 个`,
          timer: 8000,
        });
      }
      await refreshConfig();
    }).catch((err) => {
      if (isMountedRef.current) {
        showError(err instanceof Error ? err.message : '测速失败', showAlert);
      }
    });
  };

  const handleRefreshLiveSources = async () => {
    if (isRefreshing) return;

    await withLoading('refreshLiveSources', async () => {
      setIsRefreshing(true);
      try {
        const response = await fetch('/api/admin/live/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });

        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || `刷新失败: ${response.status}`);
        }

        await refreshConfig();
        if (isMountedRef.current) {
          showAlert({
            type: 'success',
            title: '刷新成功',
            message: '直播源已刷新',
            timer: 2000,
          });
        }
      } catch (err) {
        if (isMountedRef.current) {
          showError(err instanceof Error ? err.message : '刷新失败', showAlert);
        }
      } finally {
        if (isMountedRef.current) {
          setIsRefreshing(false);
        }
      }
    });
  };

  const toggleAddForm = () => {
    setShowAddForm((prev) => {
      const next = !prev;
      if (next) {
        setEditingLiveSource(null);
      }
      return next;
    });
  };

  const startEditLiveSource = (source: LiveDataSource) => {
    setShowAddForm(false);
    setEditingLiveSource({
      ...source,
      epg: source.epg ?? '',
      ua: source.ua ?? '',
      direct: Boolean(source.direct),
    });
  };

  const handleAddLiveSource = () => {
    const trimmed = trimLiveSourceFields(newLiveSource);
    if (!trimmed.name || !trimmed.key || !trimmed.url) return;
    withLoading('addLiveSource', async () => {
      await callLiveSourceApi({
        action: 'add',
        ...trimmed,
      });
      if (!isMountedRef.current) return;
      setNewLiveSource(EMPTY_LIVE_SOURCE);
      setShowAddForm(false);
    }).catch(() => undefined);
  };

  const handleEditLiveSource = () => {
    if (!editingLiveSource) return;
    const trimmed = trimLiveSourceFields(editingLiveSource);
    if (!trimmed.name || !trimmed.url) return;
    withLoading('editLiveSource', async () => {
      await callLiveSourceApi({
        action: 'edit',
        ...trimmed,
        key: editingLiveSource.key,
      });
      if (!isMountedRef.current) return;
      setEditingLiveSource(null);
    }).catch(() => undefined);
  };

  const handleCancelEdit = () => {
    setEditingLiveSource(null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = liveSources.findIndex((s) => s.key === active.id);
    const newIndex = liveSources.findIndex((s) => s.key === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    setLiveSources((prev) => arrayMove(prev, oldIndex, newIndex));
    setOrderChanged(true);
  };

  const handleSaveOrder = () => {
    const order = liveSources.map((s) => s.key);
    withLoading('saveLiveSourceOrder', async () => {
      await callLiveSourceApi({ action: 'sort', order });
      if (!isMountedRef.current) return;
      setOrderChanged(false);
      showSuccess('排序已保存', showAlert);
    }).catch(() => undefined);
  };

  return {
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
  };
}
