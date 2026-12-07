'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { pickGuestHomeRowCategoryGroups } from '@/lib/source-browser-shared';

import type {
  BrowseMode,
  Category,
  Item,
  SortBy,
  Source,
  SourceBrowserPreselect,
} from '../types';

export function useSourceBrowserState() {
  const searchParams = useSearchParams();
  const isAdultModule = searchParams.get('group') === 'adult';
  const searchQueryString = searchParams.toString();

  // 搜索面板携带源内分类 ID，访客首页携带源内分类名和聚合分区名（响应站内 URL 参数变化）。
  const preselect = useMemo<SourceBrowserPreselect>(() => {
    const params = new URLSearchParams(searchQueryString);
    return {
      source: params.get('source') || '',
      typeId: params.get('type_id') || '',
      typeName: params.get('type_name') || '',
      homeCategory: params.get('home_category') || '',
    };
  }, [searchQueryString]);

  const preselectSignature = useMemo(
    () =>
      [
        preselect.source,
        preselect.typeId,
        preselect.typeName,
        preselect.homeCategory,
      ].join('\0'),
    [preselect],
  );

  const preselectRef = useRef(preselect);
  const preselectTypeAppliedRef = useRef(false);
  const lastPreselectSignatureRef = useRef(preselectSignature);

  useEffect(() => {
    preselectRef.current = preselect;
    if (lastPreselectSignatureRef.current !== preselectSignature) {
      lastPreselectSignatureRef.current = preselectSignature;
      preselectTypeAppliedRef.current = false;
    }
  }, [preselect, preselectSignature]);

  const resolveInitialCategory = useCallback(
    (source: string, cats: Category[], fallback: string | number) => {
      if (preselectTypeAppliedRef.current) return fallback;
      preselectTypeAppliedRef.current = true;
      const currentPreselect = preselectRef.current;

      if (currentPreselect.typeName) {
        const exact = cats.find(
          (c) => c.type_name === currentPreselect.typeName,
        );
        if (exact) return exact.type_id;
      }
      if (currentPreselect.homeCategory) {
        const group = pickGuestHomeRowCategoryGroups(cats, cats.length).find(
          (g) => g.typeName === currentPreselect.homeCategory,
        );
        if (group) return group.candidates[0].type_id;
      }
      if (
        currentPreselect.typeId &&
        (!currentPreselect.source || currentPreselect.source === source)
      ) {
        return (
          cats.find((c) => String(c.type_id) === currentPreselect.typeId)
            ?.type_id ?? fallback
        );
      }
      return fallback;
    },
    [],
  );

  // 源列表筛选
  const [sourceFilter, setSourceFilter] = useState('');

  // 搜索与排序（query 为输入草稿态，committedQuery 为防抖/回车提交后的单一请求源）
  const [query, setQuery] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [mode, setMode] = useState<BrowseMode>('category');
  const [sortBy, setSortBy] = useState<SortBy>('default');

  // 二级筛选（地区 / 年份 / 关键词）
  const [filterKeyword, setFilterKeyword] = useState('');
  const [filterYear, setFilterYear] = useState<string>('');

  const commitQuery = useCallback((val: string) => {
    const trimmed = val.trim();
    setCommittedQuery(trimmed);
    setMode(trimmed ? 'search' : 'category');
  }, []);

  const resetSearchState = useCallback(() => {
    setQuery('');
    setCommittedQuery('');
    setMode('category');
  }, []);

  const filterSources = useCallback(
    (sources: Source[]) => {
      if (!sourceFilter.trim()) return sources;
      const lower = sourceFilter.trim().toLowerCase();
      return sources.filter(
        (s) =>
          s.name.toLowerCase().includes(lower) ||
          s.key.toLowerCase().includes(lower),
      );
    },
    [sourceFilter],
  );

  const filterAndSortItems = useCallback(
    (items: Item[]) => {
      let arr = [...items];
      // 关键词/地区筛选（包含于标题或备注）
      if (filterKeyword.trim()) {
        const kw = filterKeyword.trim().toLowerCase();
        arr = arr.filter(
          (i) =>
            (i.title || '').toLowerCase().includes(kw) ||
            (i.remarks || '').toLowerCase().includes(kw),
        );
      }
      // 年份筛选（精确匹配）
      if (filterYear) {
        arr = arr.filter((i) => (i.year || '').trim() === filterYear);
      }
      switch (sortBy) {
        case 'title-asc':
          return arr.sort((a, b) => a.title.localeCompare(b.title));
        case 'title-desc':
          return arr.sort((a, b) => b.title.localeCompare(a.title));
        case 'year-asc':
          return arr.sort(
            (a, b) => (parseInt(a.year) || 0) - (parseInt(b.year) || 0),
          );
        case 'year-desc':
          return arr.sort(
            (a, b) => (parseInt(b.year) || 0) - (parseInt(a.year) || 0),
          );
        default:
          return arr; // 保持上游顺序
      }
    },
    [sortBy, filterKeyword, filterYear],
  );

  return useMemo(
    () => ({
      isAdultModule,
      preselect,
      preselectSignature,
      resolveInitialCategory,
      sourceFilter,
      setSourceFilter,
      query,
      setQuery,
      committedQuery,
      commitQuery,
      mode,
      setMode,
      sortBy,
      setSortBy,
      filterKeyword,
      setFilterKeyword,
      filterYear,
      setFilterYear,
      resetSearchState,
      filterSources,
      filterAndSortItems,
    }),
    [
      isAdultModule,
      preselect,
      preselectSignature,
      resolveInitialCategory,
      sourceFilter,
      query,
      committedQuery,
      commitQuery,
      mode,
      sortBy,
      filterKeyword,
      filterYear,
      resetSearchState,
      filterSources,
      filterAndSortItems,
    ],
  );
}
