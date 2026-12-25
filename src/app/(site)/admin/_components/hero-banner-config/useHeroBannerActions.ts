'use client';

import type { DragEndEvent } from '@dnd-kit/core';
import { arrayMove } from '@dnd-kit/sortable';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { AdminConfig, HeroBannerItem } from '@/lib/admin.types';

import {
  type BannerFormState,
  computeActiveBannerSlots,
  EMPTY_FORM,
  inferBadgeFromTypeName,
  itemToForm,
  parseQuickSearchCandidates,
  type QuickSearchCandidate,
} from './heroBannerUtils';
import {
  type AlertModalState,
  showError,
  showSuccess,
  useLoadingState,
} from '../adminShared';

interface UseHeroBannerActionsOptions {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
  showAlert: (config: Omit<AlertModalState, 'isOpen'>) => void;
}

export function useHeroBannerActions({
  config,
  refreshConfig,
  showAlert,
}: UseHeroBannerActionsOptions) {
  const { isLoading, withLoading } = useLoadingState();
  const [banners, setBanners] = useState<HeroBannerItem[]>(
    () => config?.HeroBannerConfig ?? [],
  );
  const [prevConfig, setPrevConfig] = useState(config);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<BannerFormState>(EMPTY_FORM);
  const [orderChanged, setOrderChanged] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<QuickSearchCandidate[]>(
    [],
  );
  const [searching, setSearching] = useState(false);
  const [searchHint, setSearchHint] = useState<string | null>(null);
  const [fetchingHeroMedia, setFetchingHeroMedia] = useState(false);

  const isMountedRef = useRef(true);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);
  const backdropAbortRef = useRef<AbortController | null>(null);
  const backdropSeqRef = useRef(0);

  const cancelQuickSearch = () => {
    searchSeqRef.current += 1;
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
    setSearching(false);
  };

  const cancelBackdropFetch = () => {
    backdropSeqRef.current += 1;
    if (backdropAbortRef.current) {
      backdropAbortRef.current.abort();
      backdropAbortRef.current = null;
    }
    setFetchingHeroMedia(false);
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      searchSeqRef.current += 1;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      backdropSeqRef.current += 1;
      backdropAbortRef.current?.abort();
      backdropAbortRef.current = null;
    };
  }, []);

  if (prevConfig !== config) {
    setPrevConfig(config);
    if (config) {
      setBanners(config.HeroBannerConfig ?? []);
      setOrderChanged(false);
    }
  }

  const activeSlotById = useMemo(
    () => computeActiveBannerSlots(banners),
    [banners],
  );
  const enabledCount = activeSlotById.size;

  const callBannerApi = async (body: Record<string, unknown>) => {
    try {
      const resp = await fetch('/api/admin/banner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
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

  const resetFormState = () => {
    cancelQuickSearch();
    cancelBackdropFetch();
    setForm(EMPTY_FORM);
    setEditingId(null);
    setShowForm(false);
    setSearchQuery('');
    setSearchResults([]);
    setSearchHint(null);
  };

  const openAddForm = () => {
    if (showForm && !editingId) {
      resetFormState();
      return;
    }
    cancelQuickSearch();
    cancelBackdropFetch();
    setEditingId(null);
    setForm(EMPTY_FORM);
    setSearchResults([]);
    setSearchHint(null);
    setShowForm(true);
  };

  const openEditForm = (item: HeroBannerItem) => {
    cancelQuickSearch();
    cancelBackdropFetch();
    setEditingId(item.id);
    setForm(itemToForm(item));
    setSearchResults([]);
    setSearchHint(null);
    setShowForm(true);
  };

  const handleSubmitForm = () => {
    if (!form.title.trim()) return;
    const actionKey = editingId ? `updateBanner_${editingId}` : 'addBanner';
    withLoading(actionKey, async () => {
      await callBannerApi({
        action: editingId ? 'update' : 'add',
        ...(editingId ? { id: editingId } : {}),
        title: form.title.trim(),
        badgeLabel: form.badgeLabel.trim(),
        year: form.year.trim(),
        rate: form.rate.trim(),
        backdrop: form.backdrop.trim(),
        poster: form.poster.trim(),
        doubanId: form.doubanId.trim(),
        overview: form.overview.trim(),
        href: form.href.trim(),
      });
      if (!isMountedRef.current) return;
      showSuccess(editingId ? 'Banner 已更新' : 'Banner 已添加', showAlert);
      resetFormState();
    }).catch(() => undefined);
  };

  const handleToggleEnable = (item: HeroBannerItem) => {
    const action = item.disabled ? 'enable' : 'disable';
    withLoading(`toggleBanner_${item.id}`, () =>
      callBannerApi({ action, id: item.id }),
    ).catch(() => undefined);
  };

  const handleDelete = (item: HeroBannerItem) => {
    withLoading(`deleteBanner_${item.id}`, async () => {
      await callBannerApi({ action: 'delete', id: item.id });
      if (isMountedRef.current && editingId === item.id) {
        resetFormState();
      }
    }).catch(() => undefined);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = banners.findIndex((b) => b.id === active.id);
    const newIndex = banners.findIndex((b) => b.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    setBanners((prev) => arrayMove(prev, oldIndex, newIndex));
    setOrderChanged(true);
  };

  const handleSaveOrder = () => {
    const order = banners.map((b) => b.id);
    withLoading('saveBannerOrder', async () => {
      await callBannerApi({ action: 'sort', order });
      if (!isMountedRef.current) return;
      setOrderChanged(false);
      showSuccess('排序已保存', showAlert);
    }).catch(() => undefined);
  };

  const handleResetOrder = () => {
    setBanners(config?.HeroBannerConfig ?? []);
    setOrderChanged(false);
  };

  const handleQuickSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const seq = ++searchSeqRef.current;

    setSearching(true);
    setSearchHint(null);
    try {
      const resp = await fetch(
        `/api/search?q=${encodeURIComponent(q)}&mode=fast`,
        { signal: controller.signal },
      );
      if (!resp.ok) {
        throw new Error(`搜索失败: ${resp.status}`);
      }
      const data = (await resp.json()) as {
        results?: Array<{
          title?: string;
          poster?: string;
          year?: string;
          type_name?: string;
          desc?: string;
          douban_id?: number;
        }>;
      };
      if (!isMountedRef.current || searchSeqRef.current !== seq) return;
      const candidates = parseQuickSearchCandidates(data.results, 8);
      setSearchResults(candidates);
      if (candidates.length === 0) {
        setSearchHint('未找到匹配影片，可直接手动填写片名添加');
      }
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      if (!isMountedRef.current || searchSeqRef.current !== seq) return;
      setSearchHint('搜索请求失败，可直接手动填写片名添加');
    } finally {
      if (isMountedRef.current && searchSeqRef.current === seq) {
        searchAbortRef.current = null;
        setSearching(false);
      }
    }
  };

  const handleAutoFetchBackdrop = async (
    targetTitle = form.title,
    targetYear = form.year,
    targetDoubanId = form.doubanId,
  ) => {
    const title = targetTitle.trim();
    if (!title) return;
    backdropAbortRef.current?.abort();
    const controller = new AbortController();
    backdropAbortRef.current = controller;
    const seq = ++backdropSeqRef.current;

    setFetchingHeroMedia(true);
    try {
      const params = new URLSearchParams();
      params.append('title', title);
      params.append('year', targetYear.trim());
      params.append('doubanId', targetDoubanId.trim());
      const resp = await fetch(`/api/tmdb/hero?${params.toString()}`, {
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new Error(`获取失败: ${resp.status}`);
      }
      const data = (await resp.json()) as {
        info?: Record<string, { backdrop?: string; overview?: string } | null>;
      };
      if (!isMountedRef.current || backdropSeqRef.current !== seq) return;
      const info = data.info?.[title];
      if (!info?.backdrop && !info?.overview) {
        showError('未匹配到高清横图，留空时首页也会自动兜底展示', showAlert);
        return;
      }
      setForm((prev) => ({
        ...prev,
        backdrop: info.backdrop || prev.backdrop,
        overview: prev.overview || info.overview || '',
      }));
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      if (!isMountedRef.current || backdropSeqRef.current !== seq) return;
      showError('自动获取横图失败，请手动输入或留空自动补齐', showAlert);
    } finally {
      if (isMountedRef.current && backdropSeqRef.current === seq) {
        backdropAbortRef.current = null;
        setFetchingHeroMedia(false);
      }
    }
  };

  const applyCandidate = (candidate: QuickSearchCandidate) => {
    cancelBackdropFetch();
    const nextBadge = candidate.typeName
      ? inferBadgeFromTypeName(candidate.typeName)
      : '';
    setForm((prev) => ({
      ...prev,
      title: candidate.title,
      poster: candidate.poster || prev.poster,
      year: candidate.year || prev.year,
      badgeLabel: nextBadge || prev.badgeLabel,
      overview: candidate.desc ? candidate.desc.slice(0, 200) : prev.overview,
      doubanId: candidate.doubanId ? String(candidate.doubanId) : prev.doubanId,
    }));
    setSearchResults([]);
    setSearchHint(null);
  };

  return {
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
  };
}
