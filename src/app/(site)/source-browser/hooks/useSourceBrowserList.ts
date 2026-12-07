'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  pickDefaultSourceCategory,
  type SourceVideoListResult,
} from '@/lib/source-browser-shared';
import type { useSourceBrowserAnalytics } from '@/hooks/useSourceBrowserAnalytics';

import {
  type BrowseMode,
  type Category,
  type Item,
  type Source,
  toErrorMessage,
  trackAnalyticsSafely,
} from '../types';

type SourceBrowserAnalytics = ReturnType<typeof useSourceBrowserAnalytics>;

interface UseSourceBrowserListOptions {
  isAdultModule: boolean;
  preselectSource: string;
  preselectSignature: string;
  resolveInitialCategory: (
    source: string,
    cats: Category[],
    fallback: string | number,
  ) => string | number;
  mode: BrowseMode;
  committedQuery: string;
  resetSearchState: () => void;
  analytics: SourceBrowserAnalytics;
}

export function useSourceBrowserList({
  isAdultModule,
  preselectSource,
  preselectSignature,
  resolveInitialCategory,
  mode,
  committedQuery,
  resetSearchState,
  analytics,
}: UseSourceBrowserListOptions) {
  const analyticsRef = useRef(analytics);
  useEffect(() => {
    analyticsRef.current = analytics;
  }, [analytics]);

  const [sources, setSources] = useState<Source[]>([]);
  const [loadingSources, setLoadingSources] = useState(true);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [activeSourceKey, setActiveSourceKey] = useState('');

  const activeSource = useMemo(
    () => sources.find((s) => s.key === activeSourceKey),
    [sources, activeSourceKey],
  );

  const [categories, setCategories] = useState<Category[]>([]);
  const [loadingCategories, setLoadingCategories] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string | number>('');

  const [items, setItems] = useState<Item[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [availableYears, setAvailableYears] = useState<string[]>([]);
  const hasMore = page < pageCount;

  const pageRef = useRef(page);
  const pageCountRef = useRef(pageCount);
  useEffect(() => {
    pageRef.current = page;
    pageCountRef.current = pageCount;
  }, [page, pageCount]);

  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const lastFetchAtRef = useRef(0);
  const autoFillInProgressRef = useRef(false);
  const isFetchingSourcesRef = useRef(false);
  const appliedPreselectSignatureRef = useRef(preselectSignature);
  const latestPreselectSourceRef = useRef(preselectSource);
  useEffect(() => {
    latestPreselectSourceRef.current = preselectSource;
  }, [preselectSource]);
  const sourcesReqIdRef = useRef(0);
  const categoriesReqIdRef = useRef(0);
  const itemsReqIdRef = useRef(0);
  const prefetchedCategoriesRef = useRef<{
    sourceKey: string;
    categories: Category[];
  } | null>(null);
  const prefetchedListRef = useRef<{
    sourceKey: string;
    typeId: string;
    result: SourceVideoListResult;
  } | null>(null);
  const categoriesCacheRef = useRef(new Map<string, Category[]>());
  const listCacheRef = useRef(new Map<string, SourceVideoListResult>());

  const applyListResult = useCallback(
    (
      data: {
        items?: Item[];
        meta?: { page?: number; pagecount?: number };
      },
      p: number,
      append: boolean,
    ) => {
      const list: Item[] = data.items || [];
      const nextPage = Number(data.meta?.page || p);
      const nextPageCount = Number(data.meta?.pagecount || 1);
      pageRef.current = nextPage;
      pageCountRef.current = nextPageCount;
      setItems((prev) => (append ? [...prev, ...list] : list));
      setPage(nextPage);
      setPageCount(nextPageCount);
      // 更新可选年份（追加翻页时与已有年份去重合并，避免覆盖前页年份）
      const pageYears = list.map((i) => (i.year || '').trim()).filter(Boolean);
      setAvailableYears((prevYears) => {
        const merged = append ? [...prevYears, ...pageYears] : pageYears;
        const years = Array.from(new Set(merged));
        years.sort((a, b) => (parseInt(b) || 0) - (parseInt(a) || 0));
        return years;
      });
    },
    [],
  );

  // 切换普通/成人模块时在渲染阶段重置列表状态
  const [prevIsAdultModule, setPrevIsAdultModule] = useState(isAdultModule);
  if (prevIsAdultModule !== isAdultModule) {
    setPrevIsAdultModule(isAdultModule);
    setLoadingSources(true);
    setSourceError(null);
    setActiveSourceKey('');
    setCategories([]);
    setCategoryError(null);
    setActiveCategory('');
    setItems([]);
    setItemsError(null);
    setPage(1);
    setPageCount(1);
    setAvailableYears([]);
    resetSearchState();
  }

  useEffect(() => {
    const reqId = ++sourcesReqIdRef.current;
    isFetchingSourcesRef.current = true;
    prefetchedCategoriesRef.current = null;
    prefetchedListRef.current = null;

    const loadSources = async () => {
      const startTime = Date.now();
      try {
        const params = new URLSearchParams();
        if (isAdultModule) params.set('group', 'adult');
        params.set('includeCategories', '1');
        params.set('includeList', '1');
        // 服务端以 Cache-Control（下次刷新时间-1分钟）控制浏览器缓存窗口，
        // 客户端不再强制 no-store，窗口内复用浏览器缓存减少重复请求
        const res = await fetch(
          `/api/source-browser/sites?${params.toString()}`,
        );
        if (reqId !== sourcesReqIdRef.current) return;
        if (res.status === 401) {
          throw new Error('登录状态已失效，请重新登录');
        }
        if (res.status === 403) {
          throw new Error('当前账号暂无可用资源站点');
        }
        if (!res.ok) throw new Error('获取源失败');
        const data = (await res.json()) as {
          sources?: Source[];
          initialCategories?: Category[];
          initialCategory?: string | number;
          initialList?: SourceVideoListResult;
        };
        if (reqId !== sourcesReqIdRef.current) return;
        const list: Source[] = data.sources || [];
        setSources(list);

        // 📊 分析埋点：源列表加载
        trackAnalyticsSafely(() =>
          analyticsRef.current.handleSourceListLoad(
            list.length,
            Date.now() - startTime,
            list.map((s) => s.name),
          ),
        );

        if (list.length > 0) {
          // URL 带 source 预选参数时优先选中该站点，否则回退第一个
          const targetSource = latestPreselectSourceRef.current;
          const firstKey = list.some((s) => s.key === targetSource)
            ? targetSource
            : list[0].key;
          const initialCategories = data.initialCategories;
          // initialCategories/initialList 由服务端按首个源预取，仅当选中的
          // 就是首个源时才能复用；预选其他源时走客户端 fetchCategories 加载
          if (
            firstKey === list[0].key &&
            Array.isArray(initialCategories) &&
            initialCategories.length > 0
          ) {
            categoriesCacheRef.current.set(firstKey, initialCategories);
            prefetchedCategoriesRef.current = {
              sourceKey: firstKey,
              categories: initialCategories,
            };
            const picked = resolveInitialCategory(
              firstKey,
              initialCategories,
              data.initialCategory !== undefined
                ? data.initialCategory
                : (pickDefaultSourceCategory(initialCategories, isAdultModule)
                    ?.type_id ?? ''),
            );
            setCategories(initialCategories);
            setActiveCategory(picked);

            if (
              data.initialCategory !== undefined &&
              String(picked) === String(data.initialCategory) &&
              data.initialList &&
              Array.isArray(data.initialList.items)
            ) {
              listCacheRef.current.set(
                `${firstKey}:${String(picked)}`,
                data.initialList,
              );
              prefetchedListRef.current = {
                sourceKey: firstKey,
                typeId: String(picked),
                result: data.initialList,
              };
              applyListResult(data.initialList, 1, false);
            }
          }
          setActiveSourceKey(firstKey);
        }
      } catch (e: unknown) {
        if (reqId !== sourcesReqIdRef.current) return;
        const errorMessage = toErrorMessage(e, '获取源失败');
        setSourceError(errorMessage);

        // 📊 分析埋点：源列表加载错误
        trackAnalyticsSafely(() =>
          analyticsRef.current.handleSourceError('network', errorMessage, ''),
        );
      } finally {
        if (reqId === sourcesReqIdRef.current) {
          isFetchingSourcesRef.current = false;
          setLoadingSources(false);
        }
      }
    };

    void loadSources();
  }, [isAdultModule, applyListResult, resolveInitialCategory]);

  const fetchCategories = useCallback(
    async (sourceKey: string) => {
      if (!sourceKey) return;
      const cached = categoriesCacheRef.current.get(sourceKey);
      if (cached && cached.length > 0) {
        setCategoryError(null);
        setCategories(cached);
        const preferred = pickDefaultSourceCategory(cached, isAdultModule);
        setActiveCategory(
          resolveInitialCategory(sourceKey, cached, preferred?.type_id ?? ''),
        );
        return;
      }

      const reqId = ++categoriesReqIdRef.current;
      setLoadingCategories(true);
      setCategoryError(null);
      try {
        const res = await fetch(
          `/api/source-browser/categories?source=${encodeURIComponent(sourceKey)}`,
        );
        if (reqId !== categoriesReqIdRef.current) return;
        if (!res.ok) throw new Error('获取分类失败');
        const data = await res.json();
        if (reqId !== categoriesReqIdRef.current) return;
        const list: Category[] = data.categories || [];
        if (list.length > 0) {
          categoriesCacheRef.current.set(sourceKey, list);
        }
        setCategories(list);
        const preferred = pickDefaultSourceCategory(list, isAdultModule);
        setActiveCategory(
          resolveInitialCategory(sourceKey, list, preferred?.type_id ?? ''),
        );
        if (list.length === 0) {
          // 分类为空（源失去能力或缓存未热）时清空残留列表，避免展示上一源的内容
          setItems([]);
          setPage(1);
          setPageCount(1);
          setAvailableYears([]);
        }
      } catch (e: unknown) {
        if (reqId !== categoriesReqIdRef.current) return;
        setCategoryError(toErrorMessage(e, '获取分类失败'));
        setCategories([]);
        setActiveCategory('');
      } finally {
        if (reqId === categoriesReqIdRef.current) {
          setLoadingCategories(false);
        }
      }
    },
    [isAdultModule, resolveInitialCategory],
  );

  const fetchItems = useCallback(
    async (
      sourceKey: string,
      typeId: string | number,
      p = 1,
      append = false,
    ) => {
      if (!sourceKey || !typeId) return;
      const cacheKey = `${sourceKey}:${String(typeId)}`;
      if (p === 1 && !append) {
        const cached = listCacheRef.current.get(cacheKey);
        if (cached) {
          setItemsError(null);
          applyListResult(cached, 1, false);
          return;
        }
      }

      const reqId = ++itemsReqIdRef.current;
      if (append) setLoadingMore(true);
      else setLoadingItems(true);
      setItemsError(null);
      try {
        const res = await fetch(
          `/api/source-browser/list?source=${encodeURIComponent(
            sourceKey,
          )}&type_id=${encodeURIComponent(String(typeId))}&page=${p}`,
        );
        if (reqId !== itemsReqIdRef.current) return;
        if (!res.ok) throw new Error('获取列表失败');
        const data = (await res.json()) as SourceVideoListResult;
        if (reqId !== itemsReqIdRef.current) return;
        if (
          p === 1 &&
          !append &&
          Array.isArray(data.items) &&
          data.items.length > 0
        ) {
          listCacheRef.current.set(cacheKey, data);
        }
        applyListResult(data, p, append);
      } catch (e: unknown) {
        if (reqId !== itemsReqIdRef.current) return;
        setItemsError(toErrorMessage(e, '获取列表失败'));
        if (!append) setItems([]);
        setPage(1);
        setPageCount(1);
        setAvailableYears([]);
      } finally {
        if (reqId === itemsReqIdRef.current) {
          if (append) setLoadingMore(false);
          else setLoadingItems(false);
        }
      }
    },
    [applyListResult],
  );

  const fetchSearch = useCallback(
    async (sourceKey: string, q: string, p = 1, append = false) => {
      if (!sourceKey || !q) return;
      const reqId = ++itemsReqIdRef.current;
      if (append) setLoadingMore(true);
      else setLoadingItems(true);
      setItemsError(null);
      try {
        const res = await fetch(
          `/api/source-browser/search?source=${encodeURIComponent(
            sourceKey,
          )}&q=${encodeURIComponent(q)}&page=${p}`,
        );
        if (reqId !== itemsReqIdRef.current) return;
        if (!res.ok) throw new Error('搜索失败');
        const data = (await res.json()) as {
          items?: Item[];
          meta?: { page?: number; pagecount?: number };
        };
        if (reqId !== itemsReqIdRef.current) return;
        applyListResult(data, p, append);
      } catch (e: unknown) {
        if (reqId !== itemsReqIdRef.current) return;
        setItemsError(toErrorMessage(e, '搜索失败'));
        if (!append) setItems([]);
        setPage(1);
        setPageCount(1);
        setAvailableYears([]);
      } finally {
        if (reqId === itemsReqIdRef.current) {
          if (append) setLoadingMore(false);
          else setLoadingItems(false);
        }
      }
    },
    [applyListResult],
  );

  // 站内跳转变更 URL 参数（如顶栏搜索面板点击站点/分类）时，直接同步本地选中态而不重拉 /sites
  useEffect(() => {
    if (appliedPreselectSignatureRef.current === preselectSignature) {
      return undefined;
    }
    if (isFetchingSourcesRef.current || sources.length === 0) return undefined;

    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (appliedPreselectSignatureRef.current === preselectSignature) return;
      appliedPreselectSignatureRef.current = preselectSignature;
      resetSearchState();

      const targetSourceKey =
        preselectSource && sources.some((s) => s.key === preselectSource)
          ? preselectSource
          : activeSourceKey || sources[0]?.key || '';

      if (!targetSourceKey) return;

      if (targetSourceKey !== activeSourceKey) {
        setActiveSourceKey(targetSourceKey);
        return;
      }

      if (categories.length > 0) {
        const preferred = pickDefaultSourceCategory(categories, isAdultModule);
        setActiveCategory(
          resolveInitialCategory(
            targetSourceKey,
            categories,
            preferred?.type_id ?? '',
          ),
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    preselectSignature,
    preselectSource,
    sources,
    activeSourceKey,
    categories,
    isAdultModule,
    resolveInitialCategory,
    resetSearchState,
  ]);

  useEffect(() => {
    if (isFetchingSourcesRef.current || !activeSourceKey) return undefined;
    if (prefetchedCategoriesRef.current?.sourceKey === activeSourceKey) {
      prefetchedCategoriesRef.current = null;
      return undefined;
    }
    let cancelled = false;
    const load = async () => {
      await Promise.resolve();
      if (cancelled) return;
      await fetchCategories(activeSourceKey);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeSourceKey, fetchCategories]);

  useEffect(() => {
    if (
      isFetchingSourcesRef.current ||
      !activeSourceKey ||
      !activeCategory ||
      mode !== 'category'
    ) {
      return undefined;
    }
    if (
      prefetchedListRef.current?.sourceKey === activeSourceKey &&
      prefetchedListRef.current?.typeId === String(activeCategory)
    ) {
      prefetchedListRef.current = null;
      return undefined;
    }
    let cancelled = false;
    const load = async () => {
      await Promise.resolve();
      if (cancelled) return;
      // 重置列表并加载第一页
      setItems([]);
      setPage(1);
      setPageCount(1);
      await fetchItems(activeSourceKey, activeCategory, 1, false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeSourceKey, activeCategory, mode, fetchItems]);

  useEffect(() => {
    if (!activeSourceKey || mode !== 'search' || !committedQuery) {
      return undefined;
    }
    let cancelled = false;
    const load = async () => {
      await Promise.resolve();
      if (cancelled) return;
      // 重置列表并加载第一页
      setItems([]);
      setPage(1);
      setPageCount(1);
      await fetchSearch(activeSourceKey, committedQuery, 1, false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeSourceKey, mode, committedQuery, fetchSearch]);

  // IntersectionObserver 处理自动翻页（含简单节流）
  useEffect(() => {
    if (!loadMoreRef.current) return;
    const el = loadMoreRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry.isIntersecting) {
          const now = Date.now();
          const intervalOk = now - lastFetchAtRef.current > 700; // 700ms 节流
          if (
            !loadingItems &&
            !loadingMore &&
            hasMore &&
            activeSourceKey &&
            intervalOk
          ) {
            lastFetchAtRef.current = now;
            const next = page + 1;
            if (mode === 'search' && committedQuery) {
              fetchSearch(activeSourceKey, committedQuery, next, true);
            } else if (mode === 'category' && activeCategory) {
              fetchItems(activeSourceKey, activeCategory, next, true);
            }
          }
        }
      },
      { root: null, rootMargin: '200px', threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    loadingItems,
    loadingMore,
    hasMore,
    page,
    mode,
    activeSourceKey,
    activeCategory,
    committedQuery,
    fetchItems,
    fetchSearch,
  ]);

  // 首屏填充：若列表高度不足以产生滚动且仍有更多，则自动连续翻页尝试填满视口
  useEffect(() => {
    let cancelled = false;
    const tryAutoFill = async () => {
      if (cancelled || autoFillInProgressRef.current) return;
      if (!loadMoreRef.current) return;
      if (loadingItems || loadingMore || !hasMore) return;
      const sentinel = loadMoreRef.current.getBoundingClientRect();
      const inViewport = sentinel.top <= window.innerHeight + 100;
      if (!inViewport) return;

      autoFillInProgressRef.current = true;
      try {
        let iterations = 0;
        while (iterations < 5 && !cancelled) {
          // 最多连续加载5页以防过载
          if (pageRef.current >= pageCountRef.current) break;
          const now = Date.now();
          if (now - lastFetchAtRef.current <= 400) break; // 避免过于频繁
          lastFetchAtRef.current = now;
          const next = pageRef.current + 1;
          if (mode === 'search' && committedQuery) {
            await fetchSearch(activeSourceKey, committedQuery, next, true);
          } else if (mode === 'category' && activeCategory) {
            await fetchItems(activeSourceKey, activeCategory, next, true);
          } else {
            break;
          }
          iterations++;

          // 重新检测是否还在视口之内（内容增长可能已挤出视口）
          if (cancelled || !loadMoreRef.current) break;
          const rect = loadMoreRef.current.getBoundingClientRect();
          if (rect.top > window.innerHeight + 100) break;
        }
      } finally {
        autoFillInProgressRef.current = false;
      }
    };

    // 异步执行以等待布局更新
    const id = setTimeout(tryAutoFill, 50);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [
    items,
    page,
    pageCount,
    hasMore,
    loadingItems,
    loadingMore,
    mode,
    activeSourceKey,
    activeCategory,
    committedQuery,
    fetchItems,
    fetchSearch,
  ]);

  return {
    sources,
    loadingSources,
    sourceError,
    activeSourceKey,
    setActiveSourceKey,
    activeSource,
    categories,
    loadingCategories,
    categoryError,
    activeCategory,
    setActiveCategory,
    items,
    loadingItems,
    loadingMore,
    itemsError,
    hasMore,
    availableYears,
    loadMoreRef,
    fetchItems,
    fetchSearch,
  };
}
