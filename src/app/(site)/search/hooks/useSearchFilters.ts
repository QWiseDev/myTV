'use client';

import { useMemo } from 'react';

import { makeMediaGroupKey, normalizeSearchYear } from '@/lib/search-match';
import { SearchResult } from '@/lib/types';

import { SearchFilterCategory } from '@/components/SearchResultFilter';

export interface SearchFilterValues {
  source: string;
  title: string;
  year: string;
  yearOrder: 'none' | 'asc' | 'desc';
}

// 简化的年份排序：unknown/空值始终在最后
export const compareYear = (
  aYear: string,
  bYear: string,
  order: 'asc' | 'desc',
) => {
  const aNum = Number.parseInt(normalizeSearchYear(aYear), 10);
  const bNum = Number.parseInt(normalizeSearchYear(bYear), 10);
  if (Number.isNaN(aNum)) return Number.isNaN(bNum) ? 0 : 1;
  if (Number.isNaN(bNum)) return -1;

  return order === 'asc' ? aNum - bNum : bNum - aNum;
};

function matchesFilters(item: SearchResult, filters: SearchFilterValues) {
  const { source, title, year } = filters;
  return (
    (source === 'all' || item.source === source) &&
    (title === 'all' || item.title === title) &&
    (year === 'all' || (normalizeSearchYear(item.year) || 'unknown') === year)
  );
}

function compareResults(
  first: SearchResult,
  second: SearchResult,
  order: 'asc' | 'desc',
  query: string,
) {
  const byYear = compareYear(first.year, second.year, order);
  if (byYear) return byYear;
  const byMatch =
    Number(second.title === query) - Number(first.title === query);
  if (byMatch) return byMatch;
  return order === 'asc'
    ? first.title.localeCompare(second.title)
    : second.title.localeCompare(first.title);
}

/**
 * 影视搜索的筛选与聚合：聚合分组、筛选选项构建、非聚合/聚合两组
 * 筛选排序。
 */
export function useSearchFilters({
  searchResults,
  searchQuery,
  filterAll,
  filterAgg,
}: {
  searchResults: SearchResult[];
  searchQuery: string;
  filterAll: SearchFilterValues;
  filterAgg: SearchFilterValues;
}) {
  // 聚合后的结果（按标题和年份分组）
  const aggregatedResults = useMemo(() => {
    const map = new Map<string, SearchResult[]>();

    searchResults.forEach((item) => {
      const type = item.episodes.length === 1 ? 'movie' : 'tv';
      const key = `${makeMediaGroupKey(item.title, item.year)}:${type}`;
      const group = map.get(key);
      if (group) group.push(item);
      else map.set(key, [item]);
    });

    // 按出现顺序返回聚合结果
    return Array.from(map.entries());
  }, [searchResults]);

  // 构建筛选选项
  const filterOptions = useMemo(() => {
    const sourcesSet = new Map<string, string>();
    const titlesSet = new Set<string>();
    const yearsSet = new Set<string>();

    searchResults.forEach((item) => {
      if (item.source && item.source_name) {
        sourcesSet.set(item.source, item.source_name);
      }
      if (item.title) titlesSet.add(item.title);
      yearsSet.add(normalizeSearchYear(item.year) || 'unknown');
    });

    const sourceOptions: { label: string; value: string }[] = [
      { label: '全部来源', value: 'all' },
      ...Array.from(sourcesSet.entries())
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([value, label]) => ({ label, value })),
    ];

    const titleOptions: { label: string; value: string }[] = [
      { label: '全部标题', value: 'all' },
      ...Array.from(titlesSet.values())
        .sort((a, b) => a.localeCompare(b))
        .map((t) => ({ label: t, value: t })),
    ];

    // 年份: 将 unknown 放末尾
    const years = Array.from(yearsSet.values());
    const knownYears = years
      .filter((y) => y !== 'unknown')
      .sort((first, second) => compareYear(first, second, 'desc'));
    const hasUnknown = years.includes('unknown');
    const yearOptions: { label: string; value: string }[] = [
      { label: '全部年份', value: 'all' },
      ...knownYears.map((y) => ({ label: y, value: y })),
      ...(hasUnknown ? [{ label: '未知', value: 'unknown' }] : []),
    ];

    // 聚合与非聚合视图的筛选项完全一致，共用同一份数组
    const categories: SearchFilterCategory[] = [
      { key: 'source', label: '来源', options: sourceOptions },
      { key: 'title', label: '标题', options: titleOptions },
      { key: 'year', label: '年份', options: yearOptions },
    ];

    return { categoriesAll: categories, categoriesAgg: categories };
  }, [searchResults]);

  // 非聚合：应用筛选与排序
  const filteredAllResults = useMemo(() => {
    const { yearOrder } = filterAll;
    const filtered = searchResults.filter((item) =>
      matchesFilters(item, filterAll),
    );

    // 如果是无排序状态，直接返回过滤后的原始顺序
    if (yearOrder === 'none') {
      return filtered;
    }

    const query = searchQuery.trim();
    return filtered.sort((first, second) =>
      compareResults(first, second, yearOrder, query),
    );
  }, [searchResults, filterAll, searchQuery]);

  // 聚合：应用筛选与排序
  const filteredAggResults = useMemo(() => {
    const { yearOrder } = filterAgg;
    const filtered = aggregatedResults.filter(([, group]) =>
      group.some((item) => matchesFilters(item, filterAgg)),
    );

    // 如果是无排序状态，保持按关键字+年份+类型出现的原始顺序
    if (yearOrder === 'none') {
      return filtered;
    }

    const query = searchQuery.trim();
    return filtered.sort((first, second) =>
      compareResults(first[1][0], second[1][0], yearOrder, query),
    );
  }, [aggregatedResults, filterAgg, searchQuery]);

  return {
    filterOptions,
    filteredAllResults,
    filteredAggResults,
  };
}
