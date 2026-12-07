'use client';

import {
  CalendarDays,
  CalendarSearch,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  pickCalendarReleases,
  WEEKLY_RELEASE_QUESTION,
} from '@/lib/ai-agent/page-actions';
import { statsDateKey } from '@/lib/date-utils';
import { openLoginModal } from '@/lib/login-modal';
import type { ReleaseCalendarResult } from '@/lib/types';
import { useAiRecommendStatus } from '@/hooks/useAiRecommendStatus';
import { useBackToTopController } from '@/hooks/useBackToTopController';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';

import AiPageAction from '@/components/AiPageAction';

import { ReleaseGrid, ReleaseTimeline } from './_components/ReleaseCards';
import ReleaseHeader from './_components/ReleaseHeader';
import ReleaseMonth from './_components/ReleaseMonth';

const PAGE_SIZE = 20;
const EMPTY_FILTERS = {
  type: '',
  region: '',
  genre: '',
  dateFrom: '',
  dateTo: '',
  search: '',
};
const TYPES = [
  { value: '', label: '全部' },
  { value: 'movie', label: '电影' },
  { value: 'tv', label: '电视剧' },
];
const VIEWS = [
  { value: 'grid', label: '网格', name: '网格视图', Icon: LayoutGrid },
  { value: 'calendar', label: '日历', name: '日历视图', Icon: CalendarDays },
  { value: 'timeline', label: '时间线', name: '时间线视图', Icon: List },
] as const;
const fieldClass =
  'h-9 min-w-0 rounded-lg border-gray-200 bg-white text-sm text-gray-950 focus:border-green-600 focus:ring-green-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-50 dark:[color-scheme:dark]';
const actionClass =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-sm text-gray-600 transition-colors hover:bg-gray-100 hover:text-green-700 focus-visible:outline-green-600 disabled:opacity-50 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-green-300';

export default function ReleaseCalendarPage() {
  const [data, setData] = useState<ReleaseCalendarResult | null>(null);
  const [error, setError] = useState<{
    message: string;
    status?: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [view, setView] = useState<(typeof VIEWS)[number]['value']>('grid');
  const [page, setPage] = useState(1);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const { scrollToTop } = useBackToTopController({ setShowBackToTop });
  const isLoggedIn = useIsLoggedIn();
  const aiEnabled = useAiRecommendStatus({ enabled: isLoggedIn });
  const [today] = useState(() => statsDateKey(Date.now()));

  const upcoming = useMemo(
    () => data?.items.filter((item) => item.releaseDate >= today) ?? [],
    [data, today],
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const url = revision
          ? '/api/release-calendar?refresh=true'
          : '/api/release-calendar';
        const response = await fetch(url, { signal, cache: 'no-store' });
        if (!response.ok) {
          const info = await response.json().catch(() => null);
          if (signal.aborted) return;
          const { status } = response;
          if (status === 401 || status === 403) setData(null);
          const message =
            status === 401
              ? '登录已过期，重新登录后可查看上映日程。'
              : info?.error || '暂时无法获取上映日程';
          setError({ message, status });
          return;
        }
        const result: ReleaseCalendarResult = await response.json();
        if (!signal.aborted) setData(result);
      } catch {
        if (!signal.aborted)
          setError({ message: '上映日程加载失败，请检查网络后重试。' });
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  function updateFilter(key: keyof typeof filters, value: string) {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  }
  function resetFilters() {
    setFilters(EMPTY_FILTERS);
    setPage(1);
  }

  const filteredItems = useMemo(() => {
    const search = filters.search.trim().toLowerCase();
    return upcoming.filter(
      (item) =>
        (!filters.type || item.type === filters.type) &&
        (!filters.region || item.region.includes(filters.region)) &&
        (!filters.genre || item.genre.includes(filters.genre)) &&
        (!filters.dateFrom || item.releaseDate >= filters.dateFrom) &&
        (!filters.dateTo || item.releaseDate <= filters.dateTo) &&
        (!search ||
          [item.title, item.director, item.actors].some((text) =>
            text.toLowerCase().includes(search),
          )),
    );
  }, [upcoming, filters]);
  const invalidDates = Boolean(
    filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo,
  );
  const hasFilters = Object.values(filters).some(Boolean);
  const advancedFilterCount = [
    filters.region,
    filters.genre,
    filters.dateFrom || filters.dateTo,
  ].filter(Boolean).length;
  const totalPages = Math.ceil(filteredItems.length / PAGE_SIZE);
  const currentPage = Math.min(page, Math.max(1, totalPages));
  const start = (currentPage - 1) * PAGE_SIZE;
  const refresh = () => setRevision((value) => value + 1);

  return (
    <div className='mx-auto max-w-[1440px] space-y-5 px-2 py-3 text-gray-950 dark:text-gray-50 sm:space-y-6 sm:px-5 lg:px-7'>
      <ReleaseHeader today={today} nextRelease={upcoming[0]} />

      <section aria-label='筛选上映日程' className='space-y-3.5'>
        <div className='flex flex-wrap items-center justify-between gap-x-6 gap-y-3'>
          <div role='group' aria-label='作品类型' className='flex gap-1.5'>
            {TYPES.map(({ value, label }) => (
              <button
                type='button'
                key={value}
                aria-pressed={filters.type === value}
                onClick={() => updateFilter('type', value)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors focus-visible:outline-green-600 ${filters.type === value ? 'bg-green-600/10 text-green-700 dark:bg-green-400/10 dark:text-green-400' : 'text-gray-600 hover:text-green-700 dark:text-gray-300 dark:hover:text-green-300'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type='button'
            aria-controls='release-advanced-filters'
            aria-expanded={showFilters}
            onClick={() => setShowFilters((open) => !open)}
            className={`${actionClass} sm:hidden`}
          >
            <SlidersHorizontal aria-hidden className='h-4 w-4' />
            筛选{advancedFilterCount > 0 && ` (${advancedFilterCount})`}
          </button>
          <div className='flex w-full items-center gap-1.5 sm:w-auto'>
            <label className='relative min-w-0 flex-1 sm:w-64'>
              <span className='sr-only'>搜索片名、导演或演员</span>
              <Search
                aria-hidden
                className='pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500 dark:text-gray-400'
              />
              <input
                type='search'
                value={filters.search}
                onChange={(event) => updateFilter('search', event.target.value)}
                placeholder='搜索片名、导演或演员'
                className='h-9 w-full rounded-full border-transparent bg-gray-100 pl-10 pr-4 text-sm placeholder:text-gray-500 focus:border-green-600 focus:ring-green-600 dark:bg-gray-800 dark:placeholder:text-gray-400'
              />
            </label>
            <button
              type='button'
              disabled={loading}
              aria-label='刷新日程'
              onClick={refresh}
              className={actionClass}
            >
              <RefreshCw
                aria-hidden
                className={`h-4 w-4 ${loading ? 'motion-safe:animate-spin' : ''}`}
              />
              刷新
            </button>
          </div>
        </div>
        <div
          id='release-advanced-filters'
          className={`${showFilters ? 'flex' : 'hidden'} flex-wrap items-center gap-x-5 gap-y-2 rounded-xl bg-gray-50 px-3 py-3 text-sm text-gray-600 dark:bg-gray-900 dark:text-gray-300 sm:flex sm:px-4`}
        >
          {(
            [
              { key: 'region', label: '地区', options: data?.filters.regions },
              { key: 'genre', label: '题材', options: data?.filters.genres },
            ] as const
          ).map(({ key, label, options }) => (
            <label key={key} className='flex min-w-0 items-center gap-2'>
              <span className='shrink-0'>{label}</span>
              <select
                aria-label={label}
                value={filters[key]}
                onChange={(event) => updateFilter(key, event.target.value)}
                className={`${fieldClass} w-24 py-0 pl-2.5 pr-7 sm:w-28`}
              >
                <option value=''>全部</option>
                {options?.map(({ value, label, count }) => (
                  <option key={value} value={value}>
                    {label} ({count})
                  </option>
                ))}
              </select>
            </label>
          ))}
          <div
            role='group'
            aria-label='上映日期'
            className='flex min-w-0 max-w-full flex-wrap items-center gap-2'
          >
            <span className='hidden lg:inline'>上映日期</span>
            <input
              aria-label='开始日期'
              type='date'
              value={filters.dateFrom}
              max={filters.dateTo || undefined}
              onChange={(event) => updateFilter('dateFrom', event.target.value)}
              className={`${fieldClass} w-[8.4rem] px-2 py-0`}
            />
            <span>至</span>
            <input
              aria-label='结束日期'
              type='date'
              value={filters.dateTo}
              min={filters.dateFrom || undefined}
              onChange={(event) => updateFilter('dateTo', event.target.value)}
              className={`${fieldClass} w-[8.4rem] px-2 py-0`}
            />
          </div>
          {hasFilters && (
            <button
              type='button'
              onClick={resetFilters}
              className='rounded px-1 py-1.5 text-green-700 hover:underline focus-visible:outline-green-600 dark:text-green-400'
            >
              重置筛选
            </button>
          )}
        </div>
      </section>

      {isLoggedIn &&
        aiEnabled &&
        !loading &&
        !error &&
        !invalidDates &&
        filteredItems.length > 0 && (
          <AiPageAction
            key={JSON.stringify([filters, today, revision])}
            label='AI 问日历'
            defaultQuestion={WEEKLY_RELEASE_QUESTION}
            emptyText='当前筛选的上映日程中没有符合问题的作品。'
            run={(question, signal) =>
              pickCalendarReleases(question, filteredItems, today, signal)
            }
          />
        )}
      {error && (
        <div
          role='alert'
          className='flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 px-4 py-3 text-sm dark:border-gray-700'
        >
          <p>
            {error.message}
            {data && ' 当前显示上次加载的日程。'}
          </p>
          <button
            type='button'
            onClick={error.status === 401 ? openLoginModal : refresh}
            className='font-semibold text-green-700 dark:text-green-400'
          >
            {error.status === 401 ? '重新登录' : '重试'}
          </button>
        </div>
      )}
      <section aria-label='上映片单' aria-busy={loading}>
        <div className='mb-4 flex flex-wrap items-center justify-between gap-3'>
          <div className='flex items-baseline gap-2.5'>
            <h2 className='text-xl font-semibold'>上映片单</h2>
            {data && !invalidDates && (
              <span
                role='status'
                className='text-sm tabular-nums text-gray-500 dark:text-gray-400'
              >
                共 {filteredItems.length} 部
              </span>
            )}
          </div>
          <div
            role='group'
            aria-label='展示方式'
            className='flex rounded-full bg-gray-100 p-1 dark:bg-gray-800'
          >
            {VIEWS.map(({ value, label, name, Icon }) => (
              <button
                key={value}
                type='button'
                aria-label={name}
                aria-pressed={view === value}
                onClick={() => setView(value)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs focus-visible:outline-green-600 sm:px-3 sm:text-sm ${view === value ? 'bg-white font-medium text-green-700 shadow-sm dark:bg-gray-700 dark:text-green-400' : 'text-gray-600 hover:text-green-700 dark:text-gray-300 dark:hover:text-green-300'}`}
              >
                <Icon aria-hidden className='h-3.5 w-3.5' />
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading && !data && (
          <div role='status'>
            <span className='sr-only'>正在加载上映日程</span>
            <div
              aria-hidden
              className='grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3'
            >
              {Array.from({ length: 6 }, (_, index) => (
                <div
                  key={index}
                  className='h-36 rounded-lg bg-gray-100 motion-safe:animate-pulse dark:bg-gray-800'
                />
              ))}
            </div>
          </div>
        )}
        {invalidDates ? (
          <p
            role='alert'
            className='rounded-xl bg-gray-50 p-6 text-center text-sm dark:bg-gray-900'
          >
            开始日期不能晚于结束日期，请调整上映日期。
          </p>
        ) : (
          data && (
            <>
              {view === 'calendar' ? (
                <ReleaseMonth
                  key={JSON.stringify(filters)}
                  items={filteredItems}
                  today={today}
                />
              ) : filteredItems.length === 0 ? (
                <div className='flex flex-col items-center gap-3 py-16 text-center'>
                  <CalendarSearch
                    aria-hidden
                    className='h-9 w-9 text-gray-400'
                  />
                  <p className='text-sm text-gray-600 dark:text-gray-300'>
                    {hasFilters
                      ? '没有符合筛选条件的作品'
                      : '暂无已定档的影视作品'}
                  </p>
                </div>
              ) : view === 'timeline' ? (
                <ReleaseTimeline items={filteredItems} today={today} />
              ) : (
                <ReleaseGrid
                  items={filteredItems.slice(start, start + PAGE_SIZE)}
                  today={today}
                />
              )}
              {view === 'grid' && totalPages > 1 && (
                <nav
                  aria-label='片单分页'
                  className='mt-6 flex items-center justify-center gap-4 text-sm'
                >
                  <button
                    type='button'
                    onClick={() => setPage(currentPage - 1)}
                    disabled={currentPage === 1}
                    className={actionClass}
                  >
                    <ChevronLeft aria-hidden className='h-4 w-4' />
                    上一页
                  </button>
                  <span className='tabular-nums'>
                    {currentPage} / {totalPages}
                  </span>
                  <button
                    type='button'
                    onClick={() => setPage(currentPage + 1)}
                    disabled={currentPage === totalPages}
                    className={actionClass}
                  >
                    下一页
                    <ChevronRight aria-hidden className='h-4 w-4' />
                  </button>
                </nav>
              )}
              {data.items.length > 0 && (
                <p className='mt-5 text-xs text-gray-500 dark:text-gray-400'>
                  排期来自漫漫看，海报与简介由猫眼补充。
                </p>
              )}
            </>
          )
        )}
      </section>
      {showBackToTop && (
        <button
          type='button'
          onClick={scrollToTop}
          aria-label='返回顶部'
          className='fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-5 z-50 rounded-full border border-gray-200 bg-white p-3 shadow-md hover:text-green-700 dark:border-gray-700 dark:bg-gray-800 dark:hover:text-green-300 md:bottom-6'
        >
          <ChevronUp aria-hidden className='h-5 w-5' />
        </button>
      )}
    </div>
  );
}
