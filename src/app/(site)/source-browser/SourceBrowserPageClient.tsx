'use client';

import { Suspense, useCallback, useMemo } from 'react';

import { useSourceBrowserAnalytics } from '@/hooks/useSourceBrowserAnalytics';

import { SourceFilterToolbar } from './_components/SourceFilterToolbar';
import { SourcePreviewModal } from './_components/SourcePreviewModal';
import { SourceSelectorBar } from './_components/SourceSelectorBar';
import { SourceVideoGrid } from './_components/SourceVideoGrid';
import { useSourceBrowserList } from './hooks/useSourceBrowserList';
import { useSourceBrowserState } from './hooks/useSourceBrowserState';
import { useSourcePreview } from './hooks/useSourcePreview';
import SourceBrowserLoading from './loading';
import {
  type Category,
  type Item,
  type Source,
  trackAnalyticsSafely,
} from './types';

function SourceBrowserPageClient() {
  // 📊 源浏览器分析埋点
  const analytics = useSourceBrowserAnalytics({
    userId: '', // 可以根据实际用户系统传入
    userType: 'guest', // 可以根据实际用户系统传入
  });

  const {
    isAdultModule,
    preselect,
    resolveInitialCategory,
    sourceFilter,
    setSourceFilter,
    query,
    setQuery,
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
  } = useSourceBrowserState();

  const {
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
  } = useSourceBrowserList({
    isAdultModule,
    preselectSource: preselect.source,
    resolveInitialCategory,
    mode,
    query,
    resetSearchState,
    analytics,
  });

  const preview = useSourcePreview(activeSourceKey);

  const filteredSources = useMemo(
    () => filterSources(sources),
    [filterSources, sources],
  );

  const filteredAndSorted = useMemo(
    () => filterAndSortItems(items),
    [filterAndSortItems, items],
  );

  const handleSelectSource = useCallback(
    (source: Source, index: number) => {
      trackAnalyticsSafely(() =>
        analytics.handleSourceClick(
          {
            id: source.key,
            name: source.name,
            url: source.api,
            type: 'api',
            status: 'active',
            lastChecked: new Date(),
            itemCount: 0,
            category: 'unknown',
            language: 'unknown',
          },
          index,
          'all',
        ),
      );
      setActiveSourceKey(source.key);
    },
    [analytics, setActiveSourceKey],
  );

  const handleSelectCategory = useCallback(
    (category: Category) => {
      trackAnalyticsSafely(() =>
        analytics.handleFilterChange(
          'category',
          category.type_name || String(category.type_id),
        ),
      );
      setActiveCategory(category.type_id);
    },
    [analytics, setActiveCategory],
  );

  const handleFilterKeywordChange = useCallback(
    (value: string) => {
      setFilterKeyword(value);
      if (value.trim()) {
        trackAnalyticsSafely(() => analytics.handleSearch(value.trim(), 0, 0));
      }
    },
    [analytics, setFilterKeyword],
  );

  const handleQueryCommit = useCallback(
    (val: string) => {
      setMode(val.trim() ? 'search' : 'category');
      if (val.trim()) {
        fetchSearch(activeSourceKey, val.trim(), 1);
      } else if (activeCategory) {
        fetchItems(activeSourceKey, activeCategory, 1);
      }
    },
    [activeCategory, activeSourceKey, fetchItems, fetchSearch, setMode],
  );

  const handleQueryClear = useCallback(() => {
    setQuery('');
    setMode('category');
    if (activeCategory) {
      fetchItems(activeSourceKey, activeCategory, 1);
    }
  }, [activeCategory, activeSourceKey, fetchItems, setMode, setQuery]);

  const handleQueryEnter = useCallback(() => {
    setMode(query.trim() ? 'search' : 'category');
  }, [query, setMode]);

  const handleItemClick = useCallback(
    (item: Item, index: number) => {
      trackAnalyticsSafely(() =>
        analytics.handleSourceClick(
          {
            id: item.id,
            name: item.title,
            url: '',
            type: 'api',
            status: 'active',
            lastChecked: new Date(),
            itemCount: 0,
            category: activeSourceKey,
            language: 'unknown',
          },
          index,
          'category',
        ),
      );
      preview.openPreview(item);
    },
    [activeSourceKey, analytics, preview],
  );

  return (
    <div className='max-w-7xl mx-auto px-4 md:px-6 py-4 md:py-5 space-y-5'>
      <SourceSelectorBar
        isAdultModule={isAdultModule}
        sources={sources}
        filteredSources={filteredSources}
        loadingSources={loadingSources}
        sourceError={sourceError}
        activeSourceKey={activeSourceKey}
        hasActiveSource={Boolean(activeSource)}
        sourceFilter={sourceFilter}
        onSourceFilterChange={setSourceFilter}
        onSelectSource={handleSelectSource}
      />

      {activeSource && (
        <SourceFilterToolbar
          query={query}
          mode={mode}
          categories={categories}
          loadingCategories={loadingCategories}
          categoryError={categoryError}
          activeCategory={activeCategory}
          availableYears={availableYears}
          filterYear={filterYear}
          filterKeyword={filterKeyword}
          sortBy={sortBy}
          onQueryChange={setQuery}
          onQueryCommit={handleQueryCommit}
          onQueryClear={handleQueryClear}
          onQueryEnter={handleQueryEnter}
          onSelectCategory={handleSelectCategory}
          onFilterYearChange={setFilterYear}
          onFilterKeywordChange={handleFilterKeywordChange}
          onSortByChange={setSortBy}
        />
      )}

      {activeSource && (
        <SourceVideoGrid
          items={items}
          filteredAndSorted={filteredAndSorted}
          loadingItems={loadingItems}
          loadingMore={loadingMore}
          itemsError={itemsError}
          hasMore={hasMore}
          loadMoreRef={loadMoreRef}
          onItemClick={handleItemClick}
        />
      )}

      <SourcePreviewModal
        open={preview.previewOpen}
        loading={preview.previewLoading}
        error={preview.previewError}
        data={preview.previewData}
        item={preview.previewItem}
        sourceName={activeSource?.name}
        douban={preview.previewDouban}
        doubanLoading={preview.previewDoubanLoading}
        bangumi={preview.previewBangumi}
        bangumiLoading={preview.previewBangumiLoading}
        searchPick={preview.previewSearchPick}
        onClose={preview.closePreview}
        onPlay={preview.goPlay}
      />
    </div>
  );
}

export default function SourceBrowserPage() {
  return (
    <Suspense fallback={<SourceBrowserLoading />}>
      <SourceBrowserPageClient />
    </Suspense>
  );
}
