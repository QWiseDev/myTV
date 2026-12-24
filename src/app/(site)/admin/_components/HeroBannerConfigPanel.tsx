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
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  GripVertical,
  Image as ImageIcon,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { type CSSProperties, useMemo, useState } from 'react';

import type { AdminConfig, HeroBannerItem } from '@/lib/admin.types';
import { MAX_HERO_BANNERS } from '@/lib/hero-banner';
import { processImageUrl } from '@/lib/utils';

import { HERO_SLIDE_TOTAL } from '@/components/hero-carousel/types';

import {
  AlertModal,
  buttonStyles,
  showError,
  showSuccess,
  useAlertModal,
  useLoadingState,
} from './adminShared';

interface BannerFormState {
  title: string;
  badgeLabel: string;
  year: string;
  rate: string;
  backdrop: string;
  poster: string;
  doubanId: string;
  overview: string;
  href: string;
}

interface QuickSearchCandidate {
  title: string;
  poster: string;
  year: string;
  typeName: string;
  desc: string;
  doubanId?: number;
}

const EMPTY_FORM: BannerFormState = {
  title: '',
  badgeLabel: '',
  year: '',
  rate: '',
  backdrop: '',
  poster: '',
  doubanId: '',
  overview: '',
  href: '',
};

const QUICK_BADGES = ['精选推荐', '热播', '剧集', '电影', '综艺', '动漫'];

function itemToForm(item: HeroBannerItem): BannerFormState {
  return {
    title: item.title || '',
    badgeLabel: item.badgeLabel || '',
    year: item.year || '',
    rate: item.rate || '',
    backdrop: item.backdrop || '',
    poster: item.poster || '',
    doubanId: item.doubanId ? String(item.doubanId) : '',
    overview: item.overview || '',
    href: item.href || '',
  };
}

interface HeroBannerRowProps {
  banner: HeroBannerItem;
  slot?: number;
  isToggling: boolean;
  isDeleting: boolean;
  onEdit: (banner: HeroBannerItem) => void;
  onToggleEnable: (banner: HeroBannerItem) => void;
  onDelete: (banner: HeroBannerItem) => void;
}

const HeroBannerRow = ({
  banner,
  slot,
  isToggling,
  isDeleting,
  onEdit,
  onToggleEnable,
  onDelete,
}: HeroBannerRowProps) => {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: banner.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  } as CSSProperties;

  const previewUrl = banner.backdrop || banner.poster || '';
  const inActiveRange = slot !== undefined && slot <= HERO_SLIDE_TOTAL;

  return (
    <tr
      ref={setNodeRef}
      style={style}
      className='hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors select-none'
    >
      <td
        className='px-2 py-3 cursor-grab text-gray-400'
        style={{ touchAction: 'none' }}
        {...{ ...attributes, ...listeners }}
      >
        <GripVertical size={16} />
      </td>
      <td className='px-4 py-3'>
        <div className='flex items-center gap-3 min-w-[200px]'>
          <div className='relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-gray-200 dark:bg-gray-700 flex items-center justify-center'>
            {previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={processImageUrl(previewUrl)}
                alt={banner.title}
                referrerPolicy='no-referrer'
                className='h-full w-full object-cover'
              />
            ) : (
              <ImageIcon className='h-5 w-5 text-gray-400' />
            )}
          </div>
          <div className='min-w-0'>
            <div className='flex items-center gap-2'>
              <span className='font-medium text-sm text-gray-900 dark:text-gray-100 truncate max-w-[14rem]'>
                {banner.title}
              </span>
              {banner.badgeLabel && (
                <span className='shrink-0 rounded bg-green-100 dark:bg-green-900/30 px-1.5 py-0.5 text-[11px] text-green-700 dark:text-green-300'>
                  {banner.badgeLabel}
                </span>
              )}
            </div>
            <div className='mt-0.5 flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400'>
              {banner.year && <span>{banner.year}</span>}
              {banner.rate && <span>{banner.rate}分</span>}
              {banner.backdrop ? (
                <span className='text-emerald-600 dark:text-emerald-400'>
                  自定义横图
                </span>
              ) : (
                <span>自动横图</span>
              )}
              {banner.href && (
                <span className='truncate max-w-[12rem]' title={banner.href}>
                  链接: {banner.href}
                </span>
              )}
            </div>
          </div>
        </div>
      </td>
      <td className='px-4 py-3 whitespace-nowrap text-xs'>
        {banner.disabled ? (
          <span className='px-2 py-1 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'>
            已禁用
          </span>
        ) : inActiveRange ? (
          <span className='px-2 py-1 rounded-full bg-green-100 dark:bg-green-900/20 text-green-800 dark:text-green-300'>
            第 {slot} 帧优先
          </span>
        ) : (
          <span className='px-2 py-1 rounded-full bg-amber-100 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300'>
            备用（第 {slot} 位）
          </span>
        )}
      </td>
      <td className='px-4 py-3 whitespace-nowrap text-right text-sm font-medium space-x-2'>
        <button
          type='button'
          onClick={() => onEdit(banner)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${buttonStyles.roundedSecondary}`}
        >
          <Pencil size={12} />
          编辑
        </button>
        <button
          type='button'
          onClick={() => onToggleEnable(banner)}
          disabled={isToggling}
          className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-medium ${
            !banner.disabled
              ? buttonStyles.roundedDanger
              : buttonStyles.roundedSuccess
          } transition-colors ${isToggling ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          {!banner.disabled ? '禁用' : '启用'}
        </button>
        <button
          type='button'
          onClick={() => onDelete(banner)}
          disabled={isDeleting}
          className={`inline-flex items-center gap-1 ${buttonStyles.roundedSecondary} ${
            isDeleting ? 'opacity-50 cursor-not-allowed' : ''
          }`}
        >
          <Trash2 size={12} />
          删除
        </button>
      </td>
    </tr>
  );
};

function inferBadgeFromTypeName(typeName: string): string {
  if (/剧|连续剧/.test(typeName)) return '剧集';
  if (/综艺/.test(typeName)) return '综艺';
  if (/动漫|动画/.test(typeName)) return '动漫';
  if (/电影|片/.test(typeName)) return '电影';
  return typeName.slice(0, 8);
}

const HeroBannerConfigPanel = ({
  config,
  refreshConfig,
}: {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
}) => {
  const { alertModal, showAlert, hideAlert } = useAlertModal();
  const { isLoading, withLoading } = useLoadingState();
  const [banners, setBanners] = useState<HeroBannerItem[]>(
    () => config?.HeroBannerConfig ?? [],
  );
  const [prevConfig, setPrevConfig] = useState(config);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<BannerFormState>(EMPTY_FORM);
  const [orderChanged, setOrderChanged] = useState(false);

  // 快捷搜片填充
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<QuickSearchCandidate[]>(
    [],
  );
  const [searching, setSearching] = useState(false);
  const [searchHint, setSearchHint] = useState<string | null>(null);
  const [fetchingHeroMedia, setFetchingHeroMedia] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 5 },
    }),
  );

  if (prevConfig !== config) {
    setPrevConfig(config);
    if (config) {
      setBanners(config.HeroBannerConfig ?? []);
      setOrderChanged(false);
    }
  }

  // 计算每个启用条目的首页帧位（1-based）
  const activeSlotById = useMemo(() => {
    const map = new Map<string, number>();
    let slot = 0;
    for (const item of banners) {
      if (item.disabled) continue;
      slot += 1;
      map.set(item.id, slot);
    }
    return map;
  }, [banners]);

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
      showError(err instanceof Error ? err.message : '操作失败', showAlert);
      throw err;
    }
  };

  const resetFormState = () => {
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
    setEditingId(null);
    setForm(EMPTY_FORM);
    setSearchResults([]);
    setSearchHint(null);
    setShowForm(true);
  };

  const openEditForm = (item: HeroBannerItem) => {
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
      if (editingId === item.id) {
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
      setOrderChanged(false);
      showSuccess('排序已保存', showAlert);
    }).catch(() => undefined);
  };

  const handleQuickSearch = async () => {
    const q = searchQuery.trim();
    if (!q || searching) return;
    setSearching(true);
    setSearchHint(null);
    try {
      const resp = await fetch(
        `/api/search?q=${encodeURIComponent(q)}&mode=fast`,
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
      const seen = new Set<string>();
      const candidates: QuickSearchCandidate[] = [];
      for (const item of data.results ?? []) {
        const title = item.title?.trim();
        if (!title) continue;
        const dedupeKey = `${title}::${item.year?.trim() || ''}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        candidates.push({
          title,
          poster: item.poster?.trim() || '',
          year:
            item.year && item.year !== 'unknown'
              ? String(item.year).trim()
              : '',
          typeName: item.type_name?.trim() || '',
          desc: (item.desc || '').replace(/<[^>]+>/g, '').trim(),
          doubanId:
            typeof item.douban_id === 'number' && item.douban_id > 0
              ? item.douban_id
              : undefined,
        });
        if (candidates.length >= 8) break;
      }
      setSearchResults(candidates);
      if (candidates.length === 0) {
        setSearchHint('未找到匹配影片，可直接手动填写片名添加');
      }
    } catch {
      setSearchHint('搜索请求失败，可直接手动填写片名添加');
    } finally {
      setSearching(false);
    }
  };

  const handleAutoFetchBackdrop = async (
    targetTitle = form.title,
    targetYear = form.year,
    targetDoubanId = form.doubanId,
  ) => {
    const title = targetTitle.trim();
    if (!title || fetchingHeroMedia) return;
    setFetchingHeroMedia(true);
    try {
      const params = new URLSearchParams();
      params.append('title', title);
      params.append('year', targetYear.trim());
      params.append('doubanId', targetDoubanId.trim());
      const resp = await fetch(`/api/tmdb/hero?${params.toString()}`);
      if (!resp.ok) {
        throw new Error(`获取失败: ${resp.status}`);
      }
      const data = (await resp.json()) as {
        info?: Record<string, { backdrop?: string; overview?: string } | null>;
      };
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
    } catch {
      showError('自动获取横图失败，请手动输入或留空自动补齐', showAlert);
    } finally {
      setFetchingHeroMedia(false);
    }
  };

  const applyCandidate = (candidate: QuickSearchCandidate) => {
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
        <div className='p-4 bg-gray-50 dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 space-y-4'>
          <div className='flex items-center justify-between'>
            <h5 className='text-sm font-semibold text-gray-800 dark:text-gray-200'>
              {editingId ? '编辑 Banner' : '添加自定义 Banner'}
            </h5>
            <button
              type='button'
              onClick={resetFormState}
              className='text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            >
              取消
            </button>
          </div>

          {/* 快捷搜片填充 */}
          <div className='space-y-2 rounded-lg bg-white dark:bg-gray-800/70 p-3 border border-gray-200/80 dark:border-gray-700/80'>
            <label className='block text-xs font-medium text-gray-600 dark:text-gray-300'>
              快捷搜片填充（可选，也可直接在下方手动填写）
            </label>
            <div className='flex gap-2'>
              <input
                type='text'
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleQuickSearch();
                  }
                }}
                placeholder='输入片名搜索站内影片，如：庆余年、狂飙...'
                className='flex-1 px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
              <button
                type='button'
                onClick={() => void handleQuickSearch()}
                disabled={!searchQuery.trim() || searching}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg ${
                  !searchQuery.trim() || searching
                    ? buttonStyles.disabled
                    : buttonStyles.primary
                }`}
              >
                <Search size={14} />
                {searching ? '搜索中...' : '搜片'}
              </button>
            </div>
            {searchHint && (
              <p className='text-xs text-gray-500 dark:text-gray-400'>
                {searchHint}
              </p>
            )}
            {searchResults.length > 0 && (
              <div className='grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-h-56 overflow-y-auto'>
                {searchResults.map((item) => (
                  <button
                    key={`${item.title}-${item.year}`}
                    type='button'
                    onClick={() => applyCandidate(item)}
                    className='flex items-center gap-2.5 p-2 text-left rounded-lg border border-gray-200 dark:border-gray-700 hover:border-green-500 dark:hover:border-green-500 bg-gray-50/70 dark:bg-gray-900/50 transition-colors'
                  >
                    <div className='h-12 w-9 shrink-0 overflow-hidden rounded bg-gray-200 dark:bg-gray-700'>
                      {item.poster && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={processImageUrl(item.poster)}
                          alt={item.title}
                          referrerPolicy='no-referrer'
                          className='h-full w-full object-cover'
                        />
                      )}
                    </div>
                    <div className='min-w-0 flex-1'>
                      <p className='text-sm font-medium text-gray-900 dark:text-gray-100 truncate'>
                        {item.title}
                      </p>
                      <p className='text-xs text-gray-500 dark:text-gray-400 truncate'>
                        {[item.year, item.typeName]
                          .filter(Boolean)
                          .join(' · ') || '点击填充'}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 表单字段 */}
          <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3'>
            <div className='sm:col-span-2'>
              <label className='block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1'>
                片名 <span className='text-red-500'>*</span>
              </label>
              <input
                type='text'
                placeholder='必填，如：庆余年 第二季'
                value={form.title}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, title: e.target.value }))
                }
                className='w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
            </div>

            <div>
              <label className='block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1'>
                年份（可选）
              </label>
              <input
                type='text'
                placeholder='如：2026'
                value={form.year}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, year: e.target.value }))
                }
                className='w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
            </div>

            <div>
              <label className='block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1'>
                评分（可选）
              </label>
              <input
                type='text'
                placeholder='如：8.8'
                value={form.rate}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, rate: e.target.value }))
                }
                className='w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
            </div>

            <div className='sm:col-span-2'>
              <label className='block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1'>
                角标标签（可选，默认「精选推荐」）
              </label>
              <input
                type='text'
                placeholder='如：精选推荐 / 热播 / 剧集 / 电影'
                value={form.badgeLabel}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, badgeLabel: e.target.value }))
                }
                className='w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
              <div className='mt-1.5 flex flex-wrap gap-1.5'>
                {QUICK_BADGES.map((badge) => (
                  <button
                    key={badge}
                    type='button'
                    onClick={() =>
                      setForm((prev) => ({ ...prev, badgeLabel: badge }))
                    }
                    className='px-2 py-0.5 text-[11px] rounded bg-gray-200/80 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-green-100 dark:hover:bg-green-900/40'
                  >
                    {badge}
                  </button>
                ))}
              </div>
            </div>

            <div className='sm:col-span-2'>
              <label className='block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1'>
                豆瓣 ID（可选，用于预告片与剧照兜底）
              </label>
              <input
                type='text'
                inputMode='numeric'
                placeholder='纯数字，如：35725869'
                value={form.doubanId}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, doubanId: e.target.value }))
                }
                className='w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
            </div>

            <div className='sm:col-span-2 lg:col-span-4'>
              <div className='flex items-center justify-between mb-1'>
                <label className='text-xs font-medium text-gray-600 dark:text-gray-300'>
                  16:9 横图 URL（可选，留空自动从 TMDB / 豆瓣剧照获取）
                </label>
                <button
                  type='button'
                  onClick={() => void handleAutoFetchBackdrop()}
                  disabled={!form.title.trim() || fetchingHeroMedia}
                  className='inline-flex items-center gap-1 text-xs text-green-600 dark:text-green-400 hover:underline disabled:opacity-40'
                >
                  <Sparkles size={12} />
                  {fetchingHeroMedia ? '获取中...' : '按片名自动获取横图'}
                </button>
              </div>
              <input
                type='text'
                placeholder='https://... 或留空自动匹配'
                value={form.backdrop}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, backdrop: e.target.value }))
                }
                className='w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
            </div>

            <div className='sm:col-span-2'>
              <label className='block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1'>
                竖版海报 URL（可选，无横图时作背景与兜底卡）
              </label>
              <input
                type='text'
                placeholder='https://...（可选）'
                value={form.poster}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, poster: e.target.value }))
                }
                className='w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
            </div>

            <div className='sm:col-span-2'>
              <label className='block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1'>
                自定义跳转链接（可选，留空自动按片名跳转播放页）
              </label>
              <input
                type='text'
                placeholder='/play?title=... 或 https://...'
                value={form.href}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, href: e.target.value }))
                }
                className='w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
            </div>

            <div className='sm:col-span-2 lg:col-span-4'>
              <label className='block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1'>
                简介文案（可选，留空自动补齐）
              </label>
              <textarea
                rows={2}
                placeholder='展示在 Banner 标题下方的简短推荐语或剧情简介'
                value={form.overview}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, overview: e.target.value }))
                }
                className='w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
              />
            </div>
          </div>

          <div className='flex justify-end gap-2'>
            <button
              type='button'
              onClick={resetFormState}
              className={`px-4 py-2 text-sm ${buttonStyles.secondary}`}
            >
              取消
            </button>
            <button
              type='button'
              onClick={handleSubmitForm}
              disabled={
                !form.title.trim() ||
                isLoading(editingId ? `updateBanner_${editingId}` : 'addBanner')
              }
              className={`px-4 py-2 text-sm ${
                !form.title.trim() ||
                isLoading(editingId ? `updateBanner_${editingId}` : 'addBanner')
                  ? buttonStyles.disabled
                  : buttonStyles.success
              }`}
            >
              {isLoading(editingId ? `updateBanner_${editingId}` : 'addBanner')
                ? '保存中...'
                : editingId
                  ? '保存修改'
                  : '确认添加'}
            </button>
          </div>
        </div>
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
            onClick={() => {
              setBanners(config.HeroBannerConfig ?? []);
              setOrderChanged(false);
            }}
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
