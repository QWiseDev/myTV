/* eslint-disable react-hooks/exhaustive-deps, @typescript-eslint/no-explicit-any, no-empty */
'use client';

import { startTransition, useEffect, useRef, useState } from 'react';

import { safeJsonParse } from '@/lib/safe-storage';
import { SearchResult } from '@/lib/types';
import { useSearchPageAnalytics } from '@/hooks/useSearchPageAnalytics';

interface VideoSearchFilterState {
  yearOrder: 'none' | 'asc' | 'desc';
}

export interface UseVideoSearchOptions {
  viewMode: 'agg' | 'all';
  filterAgg: VideoSearchFilterState;
  filterAll: VideoSearchFilterState;
  query: string;
  revision: number;
  analytics: ReturnType<typeof useSearchPageAnalytics>;
}

/**
 * 影视/聚合搜索：流式（EventSource）与传统接口双通道、结果缓冲节流、
 * 仅在当前页签收到已提交的关键词时搜索，切换关键词或离开时取消。
 */
export function useVideoSearch({
  viewMode,
  filterAgg,
  filterAll,
  query,
  revision,
  analytics,
}: UseVideoSearchOptions) {
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [emptySearch, setEmptySearch] = useState<{
    query: string;
    revision: number;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const eventSourceRef = useRef<EventSource | null>(null);
  const [totalSources, setTotalSources] = useState(0);
  const [completedSources, setCompletedSources] = useState(0);
  const pendingResultsRef = useRef<SearchResult[]>([]);
  const flushTimerRef = useRef<number | null>(null);
  const [useFluidSearch, setUseFluidSearch] = useState(true);

  // 在“无排序”场景用于每个源批次的预排序：完全匹配标题优先，其次年份倒序，未知年份最后
  const sortBatchForNoOrder = (items: SearchResult[]) => {
    const q = query.trim();
    return items.slice().sort((a, b) => {
      const aExact = (a.title || '').trim() === q;
      const bExact = (b.title || '').trim() === q;
      if (aExact && !bExact) return -1;
      if (!aExact && bExact) return 1;

      const aNum = Number.parseInt(a.year as any, 10);
      const bNum = Number.parseInt(b.year as any, 10);
      const aValid = !Number.isNaN(aNum);
      const bValid = !Number.isNaN(bNum);
      if (aValid && !bValid) return -1;
      if (!aValid && bValid) return 1;
      if (aValid && bValid) return bNum - aNum; // 年份倒序
      return 0;
    });
  };

  useEffect(() => {
    setEmptySearch(null);
    if (!query) return;
    const controller = new AbortController();
    setSearchResults([]);
    setTotalSources(0);
    setCompletedSources(0);
    // 清理缓冲
    pendingResultsRef.current = [];
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    setIsLoading(true);

    const trimmed = query.trim();

    const savedFluidSearch = localStorage.getItem('fluidSearch');
    const currentFluidSearch =
      savedFluidSearch === null
        ? window.RUNTIME_CONFIG?.FLUID_SEARCH !== false
        : safeJsonParse<boolean>(savedFluidSearch, true);
    setUseFluidSearch(currentFluidSearch);

    if (currentFluidSearch) {
      // 流式搜索：打开新的流式连接
      const es = new EventSource(
        `/api/search/ws?q=${encodeURIComponent(trimmed)}`,
      );
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        if (!event.data) return;
        try {
          const payload = JSON.parse(event.data);
          if (controller.signal.aborted) return;
          switch (payload.type) {
            case 'start':
              setTotalSources(payload.totalSources || 0);
              setCompletedSources(0);
              break;
            case 'source_result': {
              setCompletedSources((prev) => prev + 1);
              if (
                Array.isArray(payload.results) &&
                payload.results.length > 0
              ) {
                // 缓冲新增结果，节流刷入，避免频繁重渲染导致闪烁
                const activeYearOrder =
                  viewMode === 'agg'
                    ? filterAgg.yearOrder
                    : filterAll.yearOrder;
                const incoming: SearchResult[] =
                  activeYearOrder === 'none'
                    ? sortBatchForNoOrder(payload.results as SearchResult[])
                    : (payload.results as SearchResult[]);
                pendingResultsRef.current.push(...incoming);
                if (!flushTimerRef.current) {
                  flushTimerRef.current = window.setTimeout(() => {
                    const toAppend = pendingResultsRef.current;
                    pendingResultsRef.current = [];
                    startTransition(() => {
                      setSearchResults((prev) => prev.concat(toAppend));
                    });
                    flushTimerRef.current = null;
                  }, 80);
                }
              }
              break;
            }
            case 'source_error':
              setCompletedSources((prev) => prev + 1);
              break;
            case 'complete':
              if (payload.totalResults === 0)
                setEmptySearch({ query, revision });
              setCompletedSources(payload.completedSources || totalSources);
              // 完成前确保将缓冲写入
              if (pendingResultsRef.current.length > 0) {
                const toAppend = pendingResultsRef.current;
                pendingResultsRef.current = [];
                if (flushTimerRef.current) {
                  clearTimeout(flushTimerRef.current);
                  flushTimerRef.current = null;
                }
                startTransition(() => {
                  const newResults = [...searchResults, ...toAppend];
                  setSearchResults((prev) => prev.concat(toAppend));

                  // 📊 分析埋点：流式搜索完成
                  if (query) {
                    analytics.handleSearch(query, newResults, 0, {
                      category: 'video',
                      searchType: 'general',
                      searchFrom: 'search_form',
                    });
                  }
                });
              }
              setIsLoading(false);
              try {
                es.close();
              } catch {}
              if (eventSourceRef.current === es) {
                eventSourceRef.current = null;
              }
              break;
          }
        } catch {}
      };

      es.onerror = () => {
        if (controller.signal.aborted) return;
        setIsLoading(false);
        // 错误时也清空缓冲
        if (pendingResultsRef.current.length > 0) {
          const toAppend = pendingResultsRef.current;
          pendingResultsRef.current = [];
          if (flushTimerRef.current) {
            clearTimeout(flushTimerRef.current);
            flushTimerRef.current = null;
          }
          startTransition(() => {
            setSearchResults((prev) => prev.concat(toAppend));
          });
        }
        try {
          es.close();
        } catch {}
        if (eventSourceRef.current === es) {
          eventSourceRef.current = null;
        }
      };
    } else {
      // 传统搜索：使用普通接口
      fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
        signal: controller.signal,
      })
        .then((response) => {
          if (!response.ok) throw new Error('搜索失败');
          return response.json();
        })
        .then((data) => {
          if (controller.signal.aborted) return;

          if (data.results && Array.isArray(data.results)) {
            const activeYearOrder =
              viewMode === 'agg' ? filterAgg.yearOrder : filterAll.yearOrder;
            const results: SearchResult[] =
              activeYearOrder === 'none'
                ? sortBatchForNoOrder(data.results as SearchResult[])
                : (data.results as SearchResult[]);

            setSearchResults(results);
            if (results.length === 0) setEmptySearch({ query, revision });
            setTotalSources(1);
            setCompletedSources(1);

            // 📊 分析埋点：搜索完成
            analytics.handleSearch(query, results, 0, {
              category: 'video',
              searchType: 'general',
              searchFrom: 'search_form',
            });
          }
          setIsLoading(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) setIsLoading(false);
        });
    }
    return () => {
      controller.abort();
      if (eventSourceRef.current) {
        try {
          eventSourceRef.current.close();
        } catch {}
        eventSourceRef.current = null;
      }
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingResultsRef.current = [];
    };
  }, [query, revision]);

  return {
    completedEmpty:
      emptySearch?.query === query && emptySearch.revision === revision,
    searchResults,
    isLoading,
    totalSources,
    completedSources,
    useFluidSearch,
  };
}
