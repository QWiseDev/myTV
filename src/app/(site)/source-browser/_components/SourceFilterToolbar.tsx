'use client';

import { Search } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { FilterRow, FilterTab } from './FilterRow';
import {
  type BrowseMode,
  type Category,
  SORT_OPTIONS,
  type SortBy,
} from '../types';

interface SourceFilterToolbarProps {
  query: string;
  mode: BrowseMode;
  categories: Category[];
  loadingCategories: boolean;
  categoryError: string | null;
  activeCategory: string | number;
  availableYears: string[];
  filterYear: string;
  filterKeyword: string;
  sortBy: SortBy;
  onQueryChange: (value: string) => void;
  onQueryCommit: (value: string) => void;
  onQueryClear: () => void;
  onSelectCategory: (category: Category) => void;
  onFilterYearChange: (year: string) => void;
  onFilterKeywordChange: (keyword: string) => void;
  onSortByChange: (sortBy: SortBy) => void;
}

export function SourceFilterToolbar({
  query,
  mode,
  categories,
  loadingCategories,
  categoryError,
  activeCategory,
  availableYears,
  filterYear,
  filterKeyword,
  sortBy,
  onQueryChange,
  onQueryCommit,
  onQueryClear,
  onSelectCategory,
  onFilterYearChange,
  onFilterKeywordChange,
  onSortByChange,
}: SourceFilterToolbarProps) {
  const debounceIdRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDebounce = () => {
    if (debounceIdRef.current) {
      clearTimeout(debounceIdRef.current);
      debounceIdRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearDebounce();
    };
  }, []);

  return (
    <section className='space-y-2.5'>
      <div className='relative'>
        <Search className='absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#868c96] pointer-events-none' />
        <input
          value={query}
          onChange={(e) => {
            const val = e.target.value;
            onQueryChange(val);
            clearDebounce();
            debounceIdRef.current = setTimeout(() => {
              debounceIdRef.current = null;
              onQueryCommit(val);
            }, 500);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              clearDebounce();
              onQueryCommit(query);
            }
          }}
          placeholder='输入关键词搜索当前源；清空回车恢复分类浏览'
          className='w-full pl-9 pr-9 py-2 rounded-lg border border-[#e5e8ee] dark:border-[#3a3d44] bg-white dark:bg-[#292c33] text-sm text-[#111214] dark:text-[#f5f7fc] placeholder:text-[#868c96] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 outline-none transition-colors'
        />
        {query && (
          <button
            onClick={() => {
              clearDebounce();
              onQueryClear();
            }}
            className='absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-full text-[#868c96] hover:text-[#111214] dark:hover:text-[#f5f7fc] hover:bg-[#e5e8ee] dark:hover:bg-[#3a3d44] transition-colors'
            title='清除搜索'
            aria-label='清除搜索'
          >
            <svg
              className='w-3.5 h-3.5'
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
        )}
      </div>

      {/* 分类行（爱奇艺片库式：纯文字页签 + 淡绿选中胶囊） */}
      {mode === 'category' && (
        <FilterRow>
          {loadingCategories ? (
            <div className='flex items-center gap-2 py-1 text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
              <div className='h-4 w-4 animate-spin rounded-full border-2 border-[#00b84d] border-t-transparent'></div>
              加载分类...
            </div>
          ) : categoryError ? (
            <div className='rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-600 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400'>
              {categoryError}
            </div>
          ) : categories.length === 0 ? (
            <p className='py-1 text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
              暂无分类
            </p>
          ) : (
            categories.map((c) => (
              <FilterTab
                key={String(c.type_id)}
                active={activeCategory === c.type_id}
                onClick={() => onSelectCategory(c)}
              >
                {c.type_name}
              </FilterTab>
            ))
          )}
        </FilterRow>
      )}

      {/* 年份行 */}
      {availableYears.length > 0 && (
        <FilterRow label='年份'>
          <FilterTab
            active={!filterYear}
            onClick={() => onFilterYearChange('')}
          >
            全部
          </FilterTab>
          {availableYears.map((y) => (
            <FilterTab
              key={y}
              active={filterYear === y}
              onClick={() => onFilterYearChange(filterYear === y ? '' : y)}
            >
              {y}
            </FilterTab>
          ))}
        </FilterRow>
      )}

      {/* 排序行 + 关键词筛选 */}
      <FilterRow
        label='排序'
        right={
          <input
            value={filterKeyword}
            onChange={(e) => onFilterKeywordChange(e.target.value)}
            placeholder='地区/关键词'
            className='w-32 rounded-lg border border-[#e5e8ee] bg-white px-2.5 py-1.5 text-sm text-[#111214] placeholder:text-[#868c96] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 outline-none transition-colors dark:border-[#3a3d44] dark:bg-[#292c33] dark:text-[#f5f7fc] sm:w-44'
          />
        }
      >
        {SORT_OPTIONS.map((opt) => (
          <FilterTab
            key={opt.value}
            active={sortBy === opt.value}
            onClick={() => onSortByChange(opt.value)}
          >
            {opt.label}
          </FilterTab>
        ))}
      </FilterRow>
    </section>
  );
}
