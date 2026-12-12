import { renderHook } from '@testing-library/react';

import type { SearchResult } from '@/lib/types';

import { type SearchFilterValues, useSearchFilters } from './useSearchFilters';

const filters: SearchFilterValues = {
  source: 'all',
  title: 'all',
  year: 'all',
  yearOrder: 'none',
};

const movie: SearchResult = {
  id: '1',
  title: '片名 ABC',
  year: 'unknown',
  source: 'first',
  source_name: '第一源',
  episodes: ['1'],
  episodes_titles: [],
  poster: '',
};

const alternate = { ...movie, title: '片名abc', year: '', source: 'second' };
const series = { ...movie, episodes: ['1', '2'] };
const remake = { ...movie, year: '2026' };

function renderFilters(overrides: Partial<SearchFilterValues> = {}) {
  const selected = { ...filters, ...overrides };
  return renderHook(() =>
    useSearchFilters({
      searchResults: [movie, alternate, series, remake],
      searchQuery: '片名',
      filterAll: selected,
      filterAgg: selected,
    }),
  ).result.current;
}

test('聚合同名异写的跨源结果，保留源顺序并区分年份和电影、剧集', () => {
  const { filteredAggResults } = renderFilters();
  expect(filteredAggResults.map(([, group]) => group)).toEqual([
    [movie, alternate],
    [series],
    [remake],
  ]);
});

test('按组内其他片名和未知年份筛选时，不丢失匹配的聚合卡', () => {
  const results = renderFilters({ title: alternate.title, year: 'unknown' });
  expect(results.filteredAllResults).toEqual([alternate]);
  expect(results.filteredAggResults.map(([, group]) => group)).toEqual([
    [movie, alternate],
  ]);
});

test.each(['asc', 'desc'] as const)(
  '年份排序 %s 都把未知年份放最后',
  (yearOrder) => {
    const results = renderFilters({ yearOrder });
    expect(results.filteredAllResults[0]).toBe(remake);
    expect(results.filteredAggResults[0][1]).toEqual([remake]);
  },
);
