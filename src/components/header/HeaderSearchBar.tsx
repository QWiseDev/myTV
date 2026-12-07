'use client';

import { Filter, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { navigateToSearchQuery } from '@/lib/search-navigation';

import HeaderSearchPanel from '@/components/HeaderSearchPanel';
import IqiyiSearchIcon from '@/components/icons/IqiyiSearchIcon';

const HOT_KEYWORDS_TTL_MS = 10 * 60 * 1000;
let hotKeywordsCache: { titles: string[]; expiresAt: number } | null = null;
let hotKeywordsPromise: Promise<string[]> | null = null;

async function fetchHotKeywordsCached(): Promise<string[]> {
  const now = Date.now();
  if (hotKeywordsCache && hotKeywordsCache.expiresAt > now) {
    return hotKeywordsCache.titles;
  }
  if (hotKeywordsPromise) {
    return hotKeywordsPromise;
  }
  hotKeywordsPromise = fetch('/api/douban?type=movie&tag=热门&pageSize=6')
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { list?: Array<{ title?: string }> } | null) => {
      const titles = Array.isArray(data?.list)
        ? data.list
            .map((item) => item.title?.trim())
            .filter((t): t is string => !!t)
            .slice(0, 6)
        : [];
      if (titles.length > 0) {
        hotKeywordsCache = {
          titles,
          expiresAt: Date.now() + HOT_KEYWORDS_TTL_MS,
        };
      }
      return titles;
    })
    .catch(() => [])
    .finally(() => {
      hotKeywordsPromise = null;
    });
  return hotKeywordsPromise;
}

interface HeaderSearchBarProps {
  theater: boolean;
  guest: boolean;
  initialQuery: string;
  isSearchPanelOpen: boolean;
  onSearchPanelOpenChange: (open: boolean) => void;
}

/**
 * 桌面端爱奇艺式搜索框：
 * - 框内左侧「筛选」触发搜索历史 + 片源分类弹层
 * - 登录态非剧场页支持豆瓣热词轮播（访客不请求 /api/douban 避免 401）
 * - 剧场模式为紧凑绿底按钮，默认模式为透明白底搜索按钮
 */
export function HeaderSearchBar({
  theater,
  guest,
  initialQuery,
  isSearchPanelOpen,
  onSearchPanelOpenChange,
}: HeaderSearchBarProps) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [prevInitialQuery, setPrevInitialQuery] = useState(initialQuery);
  if (prevInitialQuery !== initialQuery) {
    setPrevInitialQuery(initialQuery);
    setSearchQuery(initialQuery);
  }
  const [hotKeywords, setHotKeywords] = useState<string[]>([]);
  const [hotIndex, setHotIndex] = useState(0);

  useEffect(() => {
    if (theater || guest) {
      return;
    }
    let cancelled = false;
    fetchHotKeywordsCached().then((titles) => {
      if (!cancelled && titles.length > 0) {
        setHotKeywords(titles);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [theater, guest]);

  const activeHotKeywords = theater || guest ? [] : hotKeywords;

  useEffect(() => {
    if (activeHotKeywords.length < 2) return undefined;
    const timer = setInterval(
      () => setHotIndex((i) => (i + 1) % activeHotKeywords.length),
      5000,
    );
    return () => clearInterval(timer);
  }, [activeHotKeywords.length]);

  const runSearch = useCallback(() => {
    const query = searchQuery.trim();
    onSearchPanelOpenChange(false);
    if (query) {
      navigateToSearchQuery(query, router);
    } else {
      router.push('/search');
    }
  }, [onSearchPanelOpenChange, router, searchQuery]);

  const currentHotWord =
    activeHotKeywords.length > 0
      ? activeHotKeywords[hotIndex % activeHotKeywords.length]
      : '';

  return (
    <form
      role='search'
      onSubmit={(e) => {
        e.preventDefault();
        runSearch();
      }}
      data-search-panel-root
      className={
        theater
          ? 'relative w-[280px] shrink-0 lg:w-[380px]'
          : 'relative min-w-0 flex-1 max-w-[500px]'
      }
    >
      <div className='flex h-9 w-full items-center rounded-lg border border-white/30 bg-black/40 transition-colors focus-within:border-white/60 dark:border-white/30 dark:bg-black/40 dark:focus-within:border-white/60'>
        <button
          type='button'
          onClick={() => onSearchPanelOpenChange(true)}
          aria-label='筛选'
          className='flex h-[34px] w-[76px] shrink-0 items-center justify-center gap-1 text-sm text-white/60 transition-colors hover:bg-white/10 hover:text-white'
        >
          <Filter className='h-4 w-4 text-[#00b84d]' />
          筛选
        </button>
        <input
          type='text'
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onFocus={() => onSearchPanelOpenChange(true)}
          onClick={() => onSearchPanelOpenChange(true)}
          placeholder={activeHotKeywords.length ? '' : '搜索你想看的影视内容'}
          aria-label='搜索'
          autoComplete='off'
          className='min-w-0 flex-1 rounded-none border-0 bg-transparent px-3 text-sm text-[#f5f7fc] shadow-none outline-none placeholder:text-white/60 focus:border-transparent focus:shadow-none focus:ring-0 dark:text-[#f5f7fc] dark:placeholder:text-white/60'
        />
        {!searchQuery && currentHotWord && (
          <button
            type='button'
            onClick={() => {
              setSearchQuery(currentHotWord);
              onSearchPanelOpenChange(false);
              navigateToSearchQuery(currentHotWord, router);
            }}
            aria-label={`搜索热词 ${currentHotWord}`}
            className='pointer-events-auto absolute left-[76px] right-[82px] top-1/2 flex -translate-y-1/2 items-center gap-1.5 overflow-hidden'
          >
            <span
              key={hotIndex}
              className='animate-fade-in truncate text-sm text-white/60'
            >
              {currentHotWord}
            </span>
            <span className='shrink-0 rounded-[3px] border border-[#ff8c1a]/80 px-1 text-[10px] leading-4 text-[#ff8c1a]'>
              热
            </span>
          </button>
        )}
        {theater ? (
          <button
            type='submit'
            aria-label='搜索'
            className='flex h-[34px] w-11 shrink-0 cursor-pointer items-center justify-center rounded-r-[7px] bg-[#00b84d] text-white transition-colors hover:bg-[#009940]'
          >
            <Search className='h-4 w-4' />
          </button>
        ) : (
          <button
            type='submit'
            aria-label='搜索'
            className='flex h-[34px] w-[82px] shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-r-[7px] bg-white/10 text-base font-medium text-white transition-colors hover:bg-white/20'
          >
            <IqiyiSearchIcon className='h-6 w-6' />
            搜索
          </button>
        )}
      </div>

      <HeaderSearchPanel
        open={isSearchPanelOpen}
        onClose={() => onSearchPanelOpenChange(false)}
      />
    </form>
  );
}
