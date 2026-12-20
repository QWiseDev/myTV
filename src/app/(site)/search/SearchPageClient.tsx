/* eslint-disable react-hooks/exhaustive-deps */
'use client';

import { ChevronUp, Search, X } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { Activity, Suspense, useEffect, useState } from 'react';

import { identifyFilms } from '@/lib/ai-agent/page-actions';
import {
  addSearchHistory,
  clearSearchHistory,
  deleteSearchHistory,
  getSearchHistory,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import { safeJsonParse } from '@/lib/safe-storage';
import {
  navigateToSearchQuery,
  SEARCH_QUERY_CHANGE_EVENT,
  type SearchQueryChangeDetail,
} from '@/lib/search-navigation';
import { useAiRecommendStatus } from '@/hooks/useAiRecommendStatus';
import { useBackToTopController } from '@/hooks/useBackToTopController';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';
import { usePrefetchPlayRoute } from '@/hooks/usePrefetchPlayRoute';
import { useSearchPageAnalytics } from '@/hooks/useSearchPageAnalytics';

import AiPageAction from '@/components/AiPageAction';
import NetDiskSearchResults from '@/components/NetDiskSearchResults';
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

interface SearchPageProps {
  initialLoggedIn: boolean;
}

function SearchPageClient({ initialLoggedIn }: SearchPageProps) {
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
  const urlQuery = searchParams.get('q')?.trim() || '';
  const [inPageQuery, setInPageQuery] = useState<{
    baseUrlQuery: string;
    value: string;
  } | null>(null);
  const submittedQuery =
    inPageQuery && inPageQuery.baseUrlQuery === urlQuery
      ? inPageQuery.value
      : urlQuery;
  const [searchQuery, setSearchQuery] = useState(submittedQuery);
  const [revision, setRevision] = useState(0);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const lastRecordedHistoryRef = React.useRef<string>('');
  const searchHistoryRef = React.useRef<string[]>([]);
  const showResults = Boolean(submittedQuery);
  const retrySearch = () => setRevision((value) => value + 1);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleInPageSearch = (event: Event) => {
      const next =
        (event as CustomEvent<SearchQueryChangeDetail>).detail?.query?.trim() ||
        '';
      setInPageQuery({ baseUrlQuery: urlQuery, value: next });
    };
    const handlePopState = () => {
      if (window.location.pathname !== '/search') return;
      const next =
        new URLSearchParams(window.location.search).get('q')?.trim() || '';
      setInPageQuery({ baseUrlQuery: urlQuery, value: next });
    };
    window.addEventListener(SEARCH_QUERY_CHANGE_EVENT, handleInPageSearch);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener(SEARCH_QUERY_CHANGE_EVENT, handleInPageSearch);
      window.removeEventListener('popstate', handlePopState);
    };
  }, [urlQuery]);

  // 访客（未登录）仅保留综合影视搜索，隐藏网盘 / YouTube / 演员页签
  const isLoggedIn = useIsLoggedIn(initialLoggedIn);

  // 网盘搜索相关状态
  const [searchType, setSearchType] = useState<
    'video' | 'netdisk' | 'youtube' | 'tmdb-actor'
  >('video');
  const [visitedTabs, setVisitedTabs] = useState<
    ReadonlyArray<'video' | 'netdisk' | 'youtube' | 'tmdb-actor'>
  >(['video']);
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
    completedEmpty,
    searchResults,
    isLoading,
    totalSources,
    completedSources,
    useFluidSearch,
  } = useVideoSearch({
    viewMode,
    filterAgg,
    filterAll,
    query: effectiveSearchType === 'video' ? submittedQuery : '',
    revision,
    analytics,
  });

  const canIdentify =
    isLoggedIn &&
    completedEmpty &&
    !isLoading &&
    searchResults.length === 0 &&
    effectiveSearchType === 'video';
  const aiEnabled = useAiRecommendStatus({ enabled: canIdentify });

  // 网盘 / YouTube / TMDB演员三路搜索（各拆分至独立 hook）
  const { netdiskResults, netdiskLoading, netdiskError, netdiskTotal } =
    useNetdiskSearch(
      effectiveSearchType === 'netdisk' ? submittedQuery : '',
      revision,
    );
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
  } = useYouTubeSearch(
    effectiveSearchType === 'youtube' && youtubeMode === 'search'
      ? submittedQuery
      : '',
    revision,
  );
  const {
    tmdbActorResults,
    tmdbActorLoading,
    tmdbActorError,
    tmdbActorType,
    setTmdbActorType,
    tmdbFilterState,
    setTmdbFilterState,
  } = useTmdbActorSearch(
    effectiveSearchType === 'tmdb-actor' ? submittedQuery : '',
    revision,
  );

  // 过滤/排序与聚合分组（拆分至 useSearchFilters）
  const { filterOptions, filteredAllResults, filteredAggResults } =
    useSearchFilters({
      searchResults,
      searchQuery,
      filterAll,
      filterAgg,
    });

  useEffect(() => {
    // 无搜索参数时聚焦搜索框
    if (!searchParams.get('q')) {
      document.getElementById('searchInput')?.focus();
    }

    // 初始加载搜索历史
    getSearchHistory().then((history) => {
      searchHistoryRef.current = history;
      setSearchHistory(history);
    });

    // 监听搜索历史更新事件
    const unsubscribe = subscribeToDataUpdates(
      'searchHistoryUpdated',
      (newHistory: string[]) => {
        searchHistoryRef.current = newHistory;
        setSearchHistory(newHistory);
      },
    );

    return () => {
      unsubscribe();
    };
  }, []);

  // 登出或失效时将搜索类型重置回综合影视搜索
  const [prevIsLoggedIn, setPrevIsLoggedIn] = useState(isLoggedIn);
  if (prevIsLoggedIn !== isLoggedIn) {
    setPrevIsLoggedIn(isLoggedIn);
    if (!isLoggedIn && searchType !== 'video') {
      setSearchType('video');
    }
  }

  // 提交词变更时在渲染阶段同步输入框与建议层状态
  const [prevSubmittedQuery, setPrevSubmittedQuery] = useState(submittedQuery);
  if (prevSubmittedQuery !== submittedQuery) {
    setPrevSubmittedQuery(submittedQuery);
    setSearchQuery(submittedQuery);
    setShowSuggestions(false);
  }

  useEffect(() => {
    if (
      submittedQuery &&
      lastRecordedHistoryRef.current !== submittedQuery &&
      searchHistoryRef.current[0] !== submittedQuery
    ) {
      lastRecordedHistoryRef.current = submittedQuery;
      void addSearchHistory(submittedQuery);
    }
  }, [submittedQuery]);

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

  const submitQuery = (value: string) => {
    const query = value.trim().replace(/\s+/g, ' ');
    if (!query) return;
    setSearchQuery(query);
    setShowSuggestions(false);
    if (query === submittedQuery) {
      retrySearch();
    } else {
      navigateToSearchQuery(query, router);
    }
  };

  return (
    <>
      <div className='mx-auto mb-10 max-w-7xl overflow-visible px-4 py-4 sm:px-8 md:py-6'>
        {/* 移动端搜索条（桌面端复用页头搜索框，爱奇艺式） */}
        <div className='mb-5 md:hidden'>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submitQuery(searchQuery);
            }}
            className='relative'
          >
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
              onSelect={(value) => {
                analytics.handleSuggestionClick(value, searchQuery, 0);
                submitQuery(value);
              }}
              onClose={() => setShowSuggestions(false)}
              onEnterKey={() => submitQuery(searchQuery)}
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
                onClick={() => {
                  analytics.handleFilterChange('search_type', tab.key);
                  setSearchType(tab.key);
                  setVisitedTabs((prev) =>
                    prev.includes(tab.key) ? prev : [...prev, tab.key],
                  );
                }}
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
              {(effectiveSearchType === 'netdisk' ||
                visitedTabs.includes('netdisk')) && (
                <Activity
                  mode={
                    effectiveSearchType === 'netdisk' ? 'visible' : 'hidden'
                  }
                >
                  {/* 网盘搜索结果 */}
                  <div>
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
                  </div>
                </Activity>
              )}

              {(effectiveSearchType === 'tmdb-actor' ||
                visitedTabs.includes('tmdb-actor')) && (
                <Activity
                  mode={
                    effectiveSearchType === 'tmdb-actor' ? 'visible' : 'hidden'
                  }
                >
                  {/* TMDB演员搜索结果 */}
                  <TmdbActorResults
                    tmdbActorResults={tmdbActorResults}
                    tmdbActorLoading={tmdbActorLoading}
                    tmdbActorError={tmdbActorError}
                    tmdbActorType={tmdbActorType}
                    tmdbFilterState={tmdbFilterState}
                    tmdbFilterVisible={tmdbFilterVisible}
                    setTmdbActorType={setTmdbActorType}
                    setTmdbFilterState={setTmdbFilterState}
                    setTmdbFilterVisible={setTmdbFilterVisible}
                    onRetry={retrySearch}
                  />
                </Activity>
              )}

              {(effectiveSearchType === 'youtube' ||
                visitedTabs.includes('youtube')) && (
                <Activity
                  mode={
                    effectiveSearchType === 'youtube' ? 'visible' : 'hidden'
                  }
                >
                  {/* YouTube搜索结果 */}
                  <YouTubeSearchResults
                    youtubeResults={youtubeResults}
                    youtubeLoading={youtubeLoading}
                    youtubeError={youtubeError}
                    youtubeWarning={youtubeWarning}
                    youtubeMode={youtubeMode}
                    youtubeContentType={youtubeContentType}
                    youtubeSortOrder={youtubeSortOrder}
                    setYoutubeMode={setYoutubeMode}
                    setYoutubeResults={setYoutubeResults}
                    setYoutubeError={setYoutubeError}
                    setYoutubeWarning={setYoutubeWarning}
                    setYoutubeContentType={setYoutubeContentType}
                    setYoutubeSortOrder={setYoutubeSortOrder}
                    onRetry={retrySearch}
                  />
                </Activity>
              )}

              {(effectiveSearchType === 'video' ||
                visitedTabs.includes('video')) && (
                <Activity
                  mode={effectiveSearchType === 'video' ? 'visible' : 'hidden'}
                >
                  {/* 影视搜索结果（爱奇艺搜索页式横向卡片） */}
                  <div>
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
                    />
                    {canIdentify && aiEnabled && (
                      <AiPageAction
                        key={submittedQuery}
                        label='AI 按剧情找片'
                        emptyText='暂时没有认出作品，可以补充角色、年代或场景再搜。'
                        run={(_, signal) =>
                          identifyFilms(submittedQuery, signal)
                        }
                      />
                    )}
                  </div>
                </Activity>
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
                          onClick={() => submitQuery(item)}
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
    </>
  );
}

export default function SearchPage({ initialLoggedIn }: SearchPageProps) {
  return (
    <Suspense>
      <SearchPageClient initialLoggedIn={initialLoggedIn} />
    </Suspense>
  );
}
