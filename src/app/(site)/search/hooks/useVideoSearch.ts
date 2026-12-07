/* eslint-disable react-hooks/exhaustive-deps, @typescript-eslint/no-explicit-any, no-empty */
'use client';

import { startTransition, useEffect, useRef, useState } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { safeJsonParse } from '@/lib/safe-storage';
import { SearchResult } from '@/lib/types';
import { useSearchPageAnalytics } from '@/hooks/useSearchPageAnalytics';

interface VideoSearchCacheEntry {
  results: SearchResult[];
  totalSources: number;
  completedSources: number;
  useFluidSearch: boolean;
  expiresAt: number;
}

const VIDEO_SEARCH_CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_VIDEO_SEARCH_CACHE_SIZE = 20;
const videoSearchCache = new Map<string, VideoSearchCacheEntry>();

function makeVideoSearchCacheKey(query: string): string {
  const user =
    typeof window !== 'undefined'
      ? getAuthInfoFromBrowserCookie()?.username || '__guest__'
      : '__ssr__';
  return `${user}::${query.trim().toLowerCase()}`;
}

function getCachedVideoSearch(query: string): VideoSearchCacheEntry | null {
  const key = makeVideoSearchCacheKey(query);
  const entry = videoSearchCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    videoSearchCache.delete(key);
    return null;
  }
  videoSearchCache.delete(key);
  videoSearchCache.set(key, entry);
  return entry;
}

function setCachedVideoSearch(
  query: string,
  entry: Omit<VideoSearchCacheEntry, 'expiresAt'>,
): void {
  const key = makeVideoSearchCacheKey(query);
  if (videoSearchCache.has(key)) videoSearchCache.delete(key);
  videoSearchCache.set(key, {
    ...entry,
    expiresAt: Date.now() + VIDEO_SEARCH_CACHE_TTL_MS,
  });
  while (videoSearchCache.size > MAX_VIDEO_SEARCH_CACHE_SIZE) {
    const oldestKey = videoSearchCache.keys().next().value;
    if (oldestKey === undefined) break;
    videoSearchCache.delete(oldestKey);
  }
}

export function clearVideoSearchCacheForTests(): void {
  videoSearchCache.clear();
}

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

function readFluidSearchPref(): boolean {
  if (typeof window === 'undefined') return true;
  const savedFluidSearch = localStorage.getItem('fluidSearch');
  return savedFluidSearch === null
    ? window.RUNTIME_CONFIG?.FLUID_SEARCH !== false
    : safeJsonParse<boolean>(savedFluidSearch, true);
}

function resolveInitialVideoSearchState(query: string, revision: number) {
  const trimmed = query.trim();
  const cached =
    trimmed && revision === 0 ? getCachedVideoSearch(trimmed) : null;
  if (cached) {
    return {
      searchResults: cached.results,
      totalSources: cached.totalSources,
      completedSources: cached.completedSources,
      useFluidSearch: cached.useFluidSearch,
      emptySearch: cached.results.length === 0 ? { query, revision } : null,
      isLoading: false,
    };
  }
  return {
    searchResults: [] as SearchResult[],
    totalSources: 0,
    completedSources: 0,
    useFluidSearch: readFluidSearchPref(),
    emptySearch: null as { query: string; revision: number } | null,
    isLoading: Boolean(query),
  };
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
  const [initialState] = useState(() =>
    resolveInitialVideoSearchState(query, revision),
  );
  const [searchResults, setSearchResults] = useState<SearchResult[]>(
    initialState.searchResults,
  );
  const [emptySearch, setEmptySearch] = useState<{
    query: string;
    revision: number;
  } | null>(initialState.emptySearch);
  const [isLoading, setIsLoading] = useState(initialState.isLoading);
  const eventSourceRef = useRef<EventSource | null>(null);
  const [totalSources, setTotalSources] = useState(initialState.totalSources);
  const [completedSources, setCompletedSources] = useState(
    initialState.completedSources,
  );
  const pendingResultsRef = useRef<SearchResult[]>([]);
  const flushTimerRef = useRef<number | null>(null);
  const [useFluidSearch, setUseFluidSearch] = useState(
    initialState.useFluidSearch,
  );
  const [prevSearchKey, setPrevSearchKey] = useState({ query, revision });

  if (prevSearchKey.query !== query || prevSearchKey.revision !== revision) {
    setPrevSearchKey({ query, revision });
    if (!query) {
      setEmptySearch(null);
      setIsLoading(false);
    } else {
      const next = resolveInitialVideoSearchState(query, revision);
      setSearchResults(next.searchResults);
      setTotalSources(next.totalSources);
      setCompletedSources(next.completedSources);
      setUseFluidSearch(next.useFluidSearch);
      setEmptySearch(next.emptySearch);
      setIsLoading(next.isLoading);
    }
  }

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
    if (!query) return undefined;
    const trimmed = query.trim();
    if (revision === 0 && getCachedVideoSearch(trimmed)) {
      return undefined;
    }

    const controller = new AbortController();
    // 清理缓冲
    pendingResultsRef.current = [];
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    const currentFluidSearch = readFluidSearchPref();

    if (currentFluidSearch) {
      // 流式搜索：打开新的流式连接
      const es = new EventSource(
        `/api/search/ws?q=${encodeURIComponent(trimmed)}`,
      );
      eventSourceRef.current = es;
      let streamTotalSources = 0;
      let streamCompletedSources = 0;
      const accumulatedResults: SearchResult[] = [];

      es.onmessage = (event) => {
        if (!event.data) return;
        try {
          const payload = JSON.parse(event.data);
          if (controller.signal.aborted) return;
          switch (payload.type) {
            case 'start':
              streamTotalSources = payload.totalSources || 0;
              streamCompletedSources = 0;
              setTotalSources(streamTotalSources);
              setCompletedSources(0);
              break;
            case 'source_result': {
              streamCompletedSources += 1;
              setCompletedSources(streamCompletedSources);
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
                accumulatedResults.push(...incoming);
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
              streamCompletedSources += 1;
              setCompletedSources(streamCompletedSources);
              break;
            case 'complete': {
              const finalCompleted =
                payload.completedSources || streamTotalSources;
              if (payload.totalResults === 0) {
                setEmptySearch({ query, revision });
              }
              setCompletedSources(finalCompleted);
              setCachedVideoSearch(trimmed, {
                results: accumulatedResults,
                totalSources: streamTotalSources,
                completedSources: finalCompleted,
                useFluidSearch: true,
              });
              // 完成前确保将缓冲写入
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
              // 📊 分析埋点：流式搜索完成（使用累计全量数组，避免闭包读到空数组）
              if (query) {
                analytics.handleSearch(query, accumulatedResults, 0, {
                  category: 'video',
                  searchType: 'general',
                  searchFrom: 'search_form',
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
            setCachedVideoSearch(trimmed, {
              results,
              totalSources: 1,
              completedSources: 1,
              useFluidSearch: false,
            });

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
