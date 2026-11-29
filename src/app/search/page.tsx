/* eslint-disable react-hooks/exhaustive-deps */
'use client';

import { ChevronUp, Search, X } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { Suspense, useEffect, useState } from 'react';

import { logAccess } from '@/lib/access-log';
import {
  clearSearchHistory,
  deleteSearchHistory,
  getSearchHistory,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import { safeJsonParse } from '@/lib/safe-storage';
import { useBackToTopController } from '@/hooks/useBackToTopController';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';
import { usePrefetchPlayRoute } from '@/hooks/usePrefetchPlayRoute';
import { useSearchPageAnalytics } from '@/hooks/useSearchPageAnalytics';

import NetDiskSearchResults from '@/components/NetDiskSearchResults';
import PageLayout from '@/components/PageLayout';
import SearchSuggestions from '@/components/SearchSuggestions';

import { TmdbActorResults } from './_components/TmdbActorResults';
import { VideoResultsSection } from './_components/VideoResultsSection';
import {
  YouTubeDirectMode,
  YouTubeModeSwitch,
  YouTubeSearchResults,
} from './_components/YouTubeSearchResults';
import { useNetdiskSearch } from './hooks/useNetdiskSearch';
import { SearchFilterValues, useSearchFilters } from './hooks/useSearchFilters';
import { useTmdbActorSearch } from './hooks/useTmdbActorSearch';
import { useVideoSearch } from './hooks/useVideoSearch';
import { useYouTubeSearch } from './hooks/useYouTubeSearch';

// 搜索类型页签（爱奇艺「综合/用户」式文字页签）
const SEARCH_TYPE_TABS = [
  { key: 'video', label: '综合' },
  { key: 'netdisk', label: '网盘' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'tmdb-actor', label: '演员' },
] as const;

function SearchPageClient() {
  // 📊 搜索页面分析埋点
  const analytics = useSearchPageAnalytics({
    userId: '', // 可以根据实际用户系统传入
    userType: 'guest', // 可以根据实际用户系统传入
  });

  // 搜索历史
  const [searchHistory, setSearchHistory] = useState<string[]>([]);
  // 返回顶部按钮显示状态
  const [showBackToTop, setShowBackToTop] = useState(false);
  const { scrollToTop } = useBackToTopController({ setShowBackToTop });

  const router = useRouter();
  usePrefetchPlayRoute();
  const searchParams = useSearchParams();
  const [searchQuery, setSearchQuery] = useState('');

  // 访客（未登录）仅保留综合影视搜索，隐藏网盘 / YouTube / 演员页签
  const isLoggedIn = useIsLoggedIn();

  // 网盘搜索相关状态
  const [searchType, setSearchType] = useState<
    'video' | 'netdisk' | 'youtube' | 'tmdb-actor'
  >('video');
  const effectiveSearchType = isLoggedIn ? searchType : 'video';
  const visibleSearchTypeTabs = isLoggedIn
    ? SEARCH_TYPE_TABS
    : SEARCH_TYPE_TABS.filter((tab) => tab.key === 'video');

  // YouTube模式
  const [youtubeMode, setYoutubeMode] = useState<'search' | 'direct'>('search');

  // TMDB筛选面板显示状态
  const [tmdbFilterVisible, setTmdbFilterVisible] = useState(false);

  // 过滤器：非聚合与聚合
  const [filterAll, setFilterAll] = useState<SearchFilterValues>({
    source: 'all',
    title: 'all',
    year: 'all',
    yearOrder: 'none',
  });
  const [filterAgg, setFilterAgg] = useState<SearchFilterValues>({
    source: 'all',
    title: 'all',
    year: 'all',
    yearOrder: 'none',
  });

  // 获取默认聚合设置：只读取用户本地设置，默认为 true
  const getDefaultAggregate = () => {
    if (typeof window !== 'undefined') {
      const userSetting = localStorage.getItem('defaultAggregateSearch');
      if (userSetting !== null) {
        return safeJsonParse<boolean>(userSetting, true);
      }
    }
    return true; // 默认启用聚合
  };

  const [viewMode, setViewMode] = useState<'agg' | 'all'>(() => {
    return getDefaultAggregate() ? 'agg' : 'all';
  });

  // 影视/聚合搜索：状态、流式连接与结果缓冲（拆分至 useVideoSearch）
  const {
    searchResults,
    isLoading,
    showResults,
    showSuggestions,
    totalSources,
    completedSources,
    useFluidSearch,
    setShowResults,
    setIsLoading,
    setShowSuggestions,
  } = useVideoSearch({
    viewMode,
    filterAgg,
    filterAll,
    onQueryChange: setSearchQuery,
    analytics,
  });

  // 网盘 / YouTube / TMDB演员三路搜索（各拆分至独立 hook）
  const {
    netdiskResults,
    setNetdiskResults,
    netdiskLoading,
    netdiskError,
    setNetdiskError,
    netdiskTotal,
    setNetdiskTotal,
    handleNetDiskSearch,
  } = useNetdiskSearch();
  const {
    youtubeResults,
    setYoutubeResults,
    youtubeLoading,
    youtubeError,
    setYoutubeError,
    youtubeWarning,
    setYoutubeWarning,
    youtubeContentType,
    setYoutubeContentType,
    youtubeSortOrder,
    setYoutubeSortOrder,
    handleYouTubeSearch,
  } = useYouTubeSearch();
  const {
    tmdbActorResults,
    setTmdbActorResults,
    tmdbActorLoading,
    tmdbActorError,
    setTmdbActorError,
    tmdbActorType,
    setTmdbActorType,
    tmdbFilterState,
    setTmdbFilterState,
    handleTmdbActorSearch,
  } = useTmdbActorSearch();

  // 过滤/排序与聚合分组（拆分至 useSearchFilters）
  const { filterOptions, filteredAllResults, filteredAggResults } =
    useSearchFilters({
      searchResults,
      searchQuery,
      filterAll,
      filterAgg,
    });

  useEffect(() => {
    // 📊 记录搜索页面访问
    logAccess('search_page', {
      initialQuery: searchParams.get('q') || '',
      searchType,
      hasResults: showResults,
    });

    // 无搜索参数时聚焦搜索框
    if (!searchParams.get('q')) {
      document.getElementById('searchInput')?.focus();
    }

    // 初始加载搜索历史
    getSearchHistory().then(setSearchHistory);

    // 检查URL参数并处理初始搜索
    const initialQuery = searchParams.get('q');
    if (initialQuery) {
      setSearchQuery(initialQuery);
      setShowResults(true);
      // 如果当前是网盘搜索模式（仅登录态有效），触发网盘搜索
      if (effectiveSearchType === 'netdisk') {
        handleNetDiskSearch(initialQuery);
      }
    }

    // 监听搜索历史更新事件
    const unsubscribe = subscribeToDataUpdates(
      'searchHistoryUpdated',
      (newHistory: string[]) => {
        setSearchHistory(newHistory);
      },
    );

    return () => {
      unsubscribe();
    };
  }, []);

  // 登出或失效时将搜索类型重置回综合影视搜索
  useEffect(() => {
    if (!isLoggedIn && searchType !== 'video') {
      setSearchType('video');
    }
  }, [isLoggedIn, searchType]);

  // 监听搜索类型变化，如果切换到网盘/YouTube/TMDB演员搜索且有搜索词，立即搜索
  useEffect(() => {
    if (
      isLoggedIn &&
      (effectiveSearchType === 'netdisk' ||
        effectiveSearchType === 'youtube' ||
        effectiveSearchType === 'tmdb-actor') &&
      showResults
    ) {
      const currentQuery = searchQuery.trim() || searchParams.get('q');
      if (currentQuery) {
        if (
          effectiveSearchType === 'netdisk' &&
          !netdiskLoading &&
          !netdiskResults &&
          !netdiskError
        ) {
          handleNetDiskSearch(currentQuery);
        } else if (
          effectiveSearchType === 'youtube' &&
          !youtubeLoading &&
          !youtubeResults &&
          !youtubeError
        ) {
          handleYouTubeSearch(currentQuery);
        } else if (
          effectiveSearchType === 'tmdb-actor' &&
          !tmdbActorLoading &&
          !tmdbActorResults &&
          !tmdbActorError
        ) {
          handleTmdbActorSearch(currentQuery, tmdbActorType, tmdbFilterState);
        }
      }
    }
  }, [
    isLoggedIn,
    effectiveSearchType,
    showResults,
    searchQuery,
    searchParams,
    netdiskLoading,
    netdiskResults,
    netdiskError,
    youtubeLoading,
    youtubeResults,
    youtubeError,
    tmdbActorLoading,
    tmdbActorResults,
    tmdbActorError,
  ]);

  // 输入框内容变化时触发，显示搜索建议
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchQuery(value);

    if (value.trim()) {
      setShowSuggestions(true);
    } else {
      setShowSuggestions(false);
    }
  };

  // 搜索框聚焦时触发，显示搜索建议
  const handleInputFocus = () => {
    if (searchQuery.trim()) {
      setShowSuggestions(true);
    }
  };

  // 搜索类型切换：统一清空各路搜索状态（含此前各按钮遗漏的
  // youtubeWarning / netdiskTotal），再按目标类型触发对应搜索
  const handleSearchTypeSwitch = (
    type: 'video' | 'netdisk' | 'youtube' | 'tmdb-actor',
  ) => {
    // 📊 分析埋点：搜索类型切换
    analytics.handleFilterChange('search_type', type);
    setSearchType(type);

    setNetdiskResults(null);
    setNetdiskError(null);
    setNetdiskTotal(0);
    setYoutubeResults(null);
    setYoutubeError(null);
    setYoutubeWarning(null);
    // 注意：不重置 YouTube 排序和内容类型，保持用户选择
    setTmdbActorResults(null);
    setTmdbActorError(null);

    const currentQuery = searchQuery.trim() || searchParams?.get('q');
    if (!currentQuery || !showResults) return;

    if (type === 'netdisk') {
      handleNetDiskSearch(currentQuery);
    } else if (type === 'youtube') {
      // 强制脱离当前事件批次重新搜索
      setTimeout(() => handleYouTubeSearch(currentQuery), 0);
    } else if (type === 'tmdb-actor') {
      handleTmdbActorSearch(currentQuery, tmdbActorType, tmdbFilterState);
    } else {
      // 影视搜索由 searchParams 变化的 effect 处理
      setIsLoading(true);
      router.push(`/search?q=${encodeURIComponent(currentQuery)}`);
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim().replace(/\s+/g, ' ');
    if (!trimmed) return;

    // 回显搜索框
    setSearchQuery(trimmed);
    setShowSuggestions(false);
    setShowResults(true);

    if (effectiveSearchType === 'netdisk') {
      // 网盘搜索 - 也更新URL保持一致性
      router.push(`/search?q=${encodeURIComponent(trimmed)}`);
      handleNetDiskSearch(trimmed);
    } else if (effectiveSearchType === 'youtube') {
      // YouTube搜索
      router.push(`/search?q=${encodeURIComponent(trimmed)}`);
      handleYouTubeSearch(trimmed);
    } else if (effectiveSearchType === 'tmdb-actor') {
      // TMDB演员搜索
      router.push(`/search?q=${encodeURIComponent(trimmed)}`);
      handleTmdbActorSearch(trimmed, tmdbActorType, tmdbFilterState);
    } else {
      // 原有的影视搜索逻辑
      setIsLoading(true);
      router.push(`/search?q=${encodeURIComponent(trimmed)}`);

      // 其余由 searchParams 变化的 effect 处理
    }
  };

  const handleSuggestionSelect = (suggestion: string) => {
    // 📊 分析埋点：搜索建议点击
    analytics.handleSuggestionClick(suggestion, searchQuery, 0);

    setSearchQuery(suggestion);
    setShowSuggestions(false);

    // 自动执行搜索
    setIsLoading(true);
    setShowResults(true);

    router.push(`/search?q=${encodeURIComponent(suggestion)}`);
    // 其余由 searchParams 变化的 effect 处理
  };

  // 当前搜索词：搜索框内容优先，其次 URL q 参数（各结果区组件共用）
  const currentQuery = searchQuery.trim() || searchParams?.get('q');

  return (
    <PageLayout activePath='/search' guest={!isLoggedIn}>
      <div className='mx-auto mb-10 max-w-7xl overflow-visible px-4 py-4 sm:px-8 md:py-6'>
        {/* 移动端搜索条（桌面端复用页头搜索框，爱奇艺式） */}
        <div className='mb-5 md:hidden'>
          <form onSubmit={handleSearch} className='relative'>
            <Search className='pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#868c96]' />
            <input
              id='searchInput'
              type='text'
              value={searchQuery}
              onChange={handleInputChange}
              onFocus={handleInputFocus}
              placeholder='搜索你想看的影视内容'
              autoComplete='off'
              className='h-10 w-full rounded-full border border-[#e5e8ee] bg-[#eef0f4] pl-10 pr-10 text-sm text-[#111214] placeholder:text-[#868c96] outline-none focus:border-[#00b84d] focus:bg-white dark:border-[#3a3d44] dark:bg-[#232426] dark:text-[#f5f7fc] dark:placeholder:text-white/40 dark:focus:bg-[#1c1d1f]'
            />
            {searchQuery && (
              <button
                type='button'
                onClick={() => {
                  setSearchQuery('');
                  setShowSuggestions(false);
                  document.getElementById('searchInput')?.focus();
                }}
                aria-label='清除搜索内容'
                className='absolute right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-[#d5d9e0] text-[#5c626c] transition-colors hover:bg-[#00b84d] hover:text-white dark:bg-[#3a3d44] dark:text-white/70'
              >
                <X className='h-3.5 w-3.5' />
              </button>
            )}

            {/* 搜索建议 */}
            <SearchSuggestions
              query={searchQuery}
              isVisible={showSuggestions}
              onSelect={handleSuggestionSelect}
              onClose={() => setShowSuggestions(false)}
              onEnterKey={() => {
                // 当用户按回车键时，使用搜索框的实际内容进行搜索
                const trimmed = searchQuery.trim().replace(/\s+/g, ' ');
                if (!trimmed) return;

                // 回显搜索框
                setSearchQuery(trimmed);
                setIsLoading(true);
                setShowResults(true);
                setShowSuggestions(false);

                router.push(`/search?q=${encodeURIComponent(trimmed)}`);
              }}
            />
          </form>
        </div>

        {/* 搜索类型页签（爱奇艺综合/用户式文字页签；访客仅显示综合） */}
        <div className='flex items-center gap-6 sm:gap-8'>
          {visibleSearchTypeTabs.map((tab) => {
            const isActive = effectiveSearchType === tab.key;
            return (
              <button
                key={tab.key}
                type='button'
                onClick={() => handleSearchTypeSwitch(tab.key)}
                className={`relative pb-2 text-[15px] transition-colors ${
                  isActive
                    ? 'font-semibold text-[#111214] dark:text-white'
                    : 'text-[#7a7a7a] hover:text-[#111214] dark:text-[#9aa0ab] dark:hover:text-white'
                }`}
              >
                {tab.label}
                {isActive && (
                  <span className='absolute bottom-0 left-1/2 h-[3px] w-6 -translate-x-1/2 rounded-full bg-[#00b84d]' />
                )}
              </button>
            );
          })}
        </div>

        {/* 搜索结果或搜索历史 */}
        <div className='mt-4 overflow-visible'>
          {showResults ? (
            <section className='mb-12'>
              {effectiveSearchType === 'netdisk' ? (
                /* 网盘搜索结果 */
                <>
                  <div className='mb-4'>
                    <h2 className='text-xl font-bold text-gray-800 dark:text-gray-200'>
                      网盘搜索结果
                      {netdiskLoading && (
                        <span className='ml-2 inline-block align-middle'>
                          <span className='inline-block h-3 w-3 border-2 border-gray-300 border-t-green-500 rounded-full animate-spin'></span>
                        </span>
                      )}
                    </h2>
                  </div>
                  <NetDiskSearchResults
                    results={netdiskResults}
                    loading={netdiskLoading}
                    error={netdiskError}
                    total={netdiskTotal}
                  />
                </>
              ) : effectiveSearchType === 'tmdb-actor' ? (
                /* TMDB演员搜索结果 */
                <TmdbActorResults
                  tmdbActorResults={tmdbActorResults}
                  tmdbActorLoading={tmdbActorLoading}
                  tmdbActorError={tmdbActorError}
                  tmdbActorType={tmdbActorType}
                  tmdbFilterState={tmdbFilterState}
                  tmdbFilterVisible={tmdbFilterVisible}
                  currentQuery={currentQuery}
                  setTmdbActorType={setTmdbActorType}
                  setTmdbFilterState={setTmdbFilterState}
                  setTmdbFilterVisible={setTmdbFilterVisible}
                  handleTmdbActorSearch={handleTmdbActorSearch}
                />
              ) : effectiveSearchType === 'youtube' ? (
                /* YouTube搜索结果 */
                <YouTubeSearchResults
                  youtubeResults={youtubeResults}
                  youtubeLoading={youtubeLoading}
                  youtubeError={youtubeError}
                  youtubeWarning={youtubeWarning}
                  youtubeMode={youtubeMode}
                  youtubeContentType={youtubeContentType}
                  youtubeSortOrder={youtubeSortOrder}
                  currentQuery={currentQuery}
                  setYoutubeMode={setYoutubeMode}
                  setYoutubeResults={setYoutubeResults}
                  setYoutubeError={setYoutubeError}
                  setYoutubeWarning={setYoutubeWarning}
                  setYoutubeContentType={setYoutubeContentType}
                  setYoutubeSortOrder={setYoutubeSortOrder}
                  handleYouTubeSearch={handleYouTubeSearch}
                />
              ) : (
                /* 影视搜索结果（爱奇艺搜索页式横向卡片） */
                <>
                  {/* 找到结果提示行（含流式搜索进度） */}
                  <div className='mt-4 flex items-center gap-2.5 text-sm text-[#9aa0ab] dark:text-[#8a8a8a]'>
                    已为您找到相关结果
                    {totalSources > 0 && useFluidSearch && (
                      <span className='tabular-nums'>
                        {completedSources}/{totalSources}
                      </span>
                    )}
                    {isLoading && useFluidSearch && (
                      <span className='inline-block h-3 w-3 animate-spin rounded-full border-2 border-[#d5d9e0] border-t-[#00b84d] dark:border-[#3a3d44] dark:border-t-[#00d157]' />
                    )}
                  </div>
                  <VideoResultsSection
                    viewMode={viewMode}
                    setViewMode={setViewMode}
                    filterAll={filterAll}
                    setFilterAll={setFilterAll}
                    filterAgg={filterAgg}
                    setFilterAgg={setFilterAgg}
                    filterOptions={filterOptions}
                    filteredAllResults={filteredAllResults}
                    filteredAggResults={filteredAggResults}
                    searchQuery={searchQuery}
                    isLoading={isLoading}
                    totalSources={totalSources}
                    completedSources={completedSources}
                    useFluidSearch={useFluidSearch}
                  />
                </>
              )}
            </section>
          ) : (
            /* 搜索历史或YouTube无搜索状态 */
            <>
              {/* 搜索历史 - 优先显示 */}
              {searchHistory.length > 0 && (
                <section className='mb-12'>
                  <h2 className='mb-4 text-left text-base font-semibold text-[#111214] dark:text-[#f5f7fc]'>
                    搜索历史
                    {searchHistory.length > 0 && (
                      <button
                        onClick={() => {
                          clearSearchHistory(); // 事件监听会自动更新界面
                        }}
                        className='ml-3 text-sm font-normal text-[#9aa0ab] transition-colors hover:text-[#009940] dark:text-[#6b727c] dark:hover:text-[#00d157]'
                      >
                        清空
                      </button>
                    )}
                  </h2>
                  <div className='flex flex-wrap gap-2'>
                    {searchHistory.map((item) => (
                      <div key={item} className='relative group'>
                        <button
                          onClick={() => {
                            setSearchQuery(item);
                            router.push(
                              `/search?q=${encodeURIComponent(item.trim())}`,
                            );
                          }}
                          className='rounded-full bg-[#eef0f4] px-3.5 py-1.5 text-sm text-[#5c626c] transition-colors hover:bg-[#e6f9ef] hover:text-[#009940] dark:bg-[#232426] dark:text-[#9aa0ab] dark:hover:bg-[#172e25] dark:hover:text-[#57e07a]'
                        >
                          {item}
                        </button>
                        {/* 删除按钮 */}
                        <button
                          aria-label='删除搜索历史'
                          onClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            deleteSearchHistory(item); // 事件监听会自动更新界面
                          }}
                          className='absolute -top-1 -right-1 w-4 h-4 opacity-0 group-hover:opacity-100 bg-gray-400 hover:bg-red-500 text-white rounded-full flex items-center justify-center text-[10px] transition-colors'
                        >
                          <X className='w-3 h-3' />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* YouTube特殊模式显示 - 在搜索历史之后 */}
              {effectiveSearchType === 'youtube' && (
                <section className='mb-12'>
                  <div className='mb-4'>
                    <h2 className='text-xl font-bold text-gray-800 dark:text-gray-200'>
                      YouTube视频
                    </h2>

                    {/* YouTube模式切换 */}
                    <YouTubeModeSwitch
                      youtubeMode={youtubeMode}
                      setYoutubeMode={setYoutubeMode}
                      setYoutubeResults={setYoutubeResults}
                      setYoutubeError={setYoutubeError}
                      setYoutubeWarning={setYoutubeWarning}
                    />
                  </div>

                  {/* YouTube内容区域 */}
                  {youtubeMode === 'direct' ? (
                    /* 直接播放模式 */
                    <YouTubeDirectMode />
                  ) : (
                    /* 搜索模式提示 */
                    <div className='text-center text-gray-500 py-8 dark:text-gray-400'>
                      <div className='mb-4'>
                        <svg
                          className='w-16 h-16 mx-auto text-gray-300 dark:text-gray-600'
                          fill='currentColor'
                          viewBox='0 0 20 20'
                        >
                          <path
                            fillRule='evenodd'
                            d='M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z'
                            clipRule='evenodd'
                          />
                        </svg>
                      </div>
                      <p className='text-lg mb-2'>在上方搜索框输入关键词</p>
                      <p className='text-sm'>开始搜索YouTube视频</p>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {/* 返回顶部悬浮按钮 */}
      <button
        onClick={scrollToTop}
        className={`fixed bottom-6 right-6 z-50 w-12 h-12 bg-[#00b84d] hover:bg-[#009940] text-white rounded-full shadow-lg hover:shadow-xl transition-all duration-300 flex items-center justify-center ${
          showBackToTop
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 translate-y-4 pointer-events-none'
        }`}
        aria-label='返回顶部'
      >
        <ChevronUp className='w-6 h-6' />
      </button>
    </PageLayout>
  );
}

export default function SearchPage() {
  return (
    <Suspense>
      <SearchPageClient />
    </Suspense>
  );
}
