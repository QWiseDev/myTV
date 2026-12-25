'use client';

import { Search, Sparkles } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';

import { processImageUrl } from '@/lib/utils';

import {
  type BannerFormState,
  QUICK_BADGES,
  type QuickSearchCandidate,
} from './heroBannerUtils';
import { buttonStyles } from '../adminShared';

interface HeroBannerFormProps {
  editingId: string | null;
  form: BannerFormState;
  setForm: Dispatch<SetStateAction<BannerFormState>>;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  searchResults: QuickSearchCandidate[];
  searching: boolean;
  searchHint: string | null;
  fetchingHeroMedia: boolean;
  isSubmitting: boolean;
  onQuickSearch: () => void;
  onApplyCandidate: (candidate: QuickSearchCandidate) => void;
  onAutoFetchBackdrop: () => void;
  onSubmit: () => void;
  onCancel: () => void;
}

export function HeroBannerForm({
  editingId,
  form,
  setForm,
  searchQuery,
  onSearchQueryChange,
  searchResults,
  searching,
  searchHint,
  fetchingHeroMedia,
  isSubmitting,
  onQuickSearch,
  onApplyCandidate,
  onAutoFetchBackdrop,
  onSubmit,
  onCancel,
}: HeroBannerFormProps) {
  return (
    <div className='p-4 bg-gray-50 dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 space-y-4'>
      <div className='flex items-center justify-between'>
        <h5 className='text-sm font-semibold text-gray-800 dark:text-gray-200'>
          {editingId ? '编辑 Banner' : '添加自定义 Banner'}
        </h5>
        <button
          type='button'
          onClick={onCancel}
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
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onQuickSearch();
              }
            }}
            placeholder='输入片名搜索站内影片，如：庆余年、狂飙...'
            className='flex-1 px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100'
          />
          <button
            type='button'
            onClick={onQuickSearch}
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
                onClick={() => onApplyCandidate(item)}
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
                    {[item.year, item.typeName].filter(Boolean).join(' · ') ||
                      '点击填充'}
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
              onClick={onAutoFetchBackdrop}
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
          onClick={onCancel}
          className={`px-4 py-2 text-sm ${buttonStyles.secondary}`}
        >
          取消
        </button>
        <button
          type='button'
          onClick={onSubmit}
          disabled={!form.title.trim() || isSubmitting}
          className={`px-4 py-2 text-sm ${
            !form.title.trim() || isSubmitting
              ? buttonStyles.disabled
              : buttonStyles.success
          }`}
        >
          {isSubmitting ? '保存中...' : editingId ? '保存修改' : '确认添加'}
        </button>
      </div>
    </div>
  );
}
