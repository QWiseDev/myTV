'use client';

import { Search } from 'lucide-react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, { useCallback, useEffect, useState } from 'react';

import { SIDEBAR_OFFSET_CLASS } from '@/lib/constants/layout';
import {
  SEARCH_QUERY_CHANGE_EVENT,
  type SearchQueryChangeDetail,
} from '@/lib/search-navigation';
import { useAiRecommendStatus } from '@/hooks/useAiRecommendStatus';
import type { NavMenuItem } from '@/hooks/useNavMenus';

import AIRecommendButton from './AIRecommendButton';
import { HeaderSearchBar } from './header/HeaderSearchBar';
import { HeaderTheaterNav } from './header/HeaderTheaterNav';
import HeaderDirectMessages from './HeaderDirectMessages';
import HeaderHistoryPanel from './HeaderHistoryPanel';
import LineSelector from './LineSelector';
import Logo from './Logo';
import { UserMenu } from './UserMenu';

const HeaderAiAssistantModal = dynamic(
  () => import('./HeaderAiAssistantModal'),
  { ssr: false },
);

interface HeaderProps {
  activePath: string;
  menuItems: NavMenuItem[];
  /** 剧场模式（播放页/直播页）：爱奇艺播放页式顶部横向导航（左侧栏仅用于浏览页） */
  theater?: boolean;
  /** 访客模式：即使客户端残留失效 cookie 也按未登录态渲染顶栏 */
  guest?: boolean;
}

/**
 * 顶部栏（爱奇艺式）：
 * - 默认（首页/浏览页）：左侧 SideNav 承担导航，顶部为居中搜索框 + 右侧操作区；
 * - 剧场模式（播放/直播页）：深色顶栏 + 横向导航 + 搜索框 + 右侧操作区，内容全宽；
 * - 移动端：Logo 左上、搜索入口与右上角用户头像（导航走底部栏）。
 * 三种形态共享同一份定位几何（headerGeometry），只差底色皮肤与内容。
 */
const Header = ({
  activePath,
  menuItems,
  theater = false,
  guest = false,
}: HeaderProps) => {
  const router = useRouter();
  const pathname = usePathname();
  const queryString = useSearchParams().toString();
  const [isSearchPanelOpen, setIsSearchPanelOpen] = useState(false);
  const [heroAtTop, setHeroAtTop] = useState(true);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [hasOpenedAiModal, setHasOpenedAiModal] = useState(false);

  const isPlayPage = pathname === '/play' || activePath === '/play';
  const aiEnabled = useAiRecommendStatus({
    enabled: !guest && !isPlayPage,
  });
  const showHeaderAiAssistant = !guest && !isPlayPage && aiEnabled;

  const handleOpenAiModal = () => {
    setIsSearchPanelOpen(false);
    setHasOpenedAiModal(true);
    setIsAiModalOpen(true);
  };

  // 首页（含登录与访客首页 Banner，非剧场模式）启用「顶部透明」行为；滚动离开顶部即恢复毛玻璃
  const isHeroHeaderCandidate = !theater && pathname === '/';
  useEffect(() => {
    if (!isHeroHeaderCandidate) return undefined;
    const handleScroll = () => setHeroAtTop(window.scrollY <= 24);
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [isHeroHeaderCandidate]);

  const heroHeaderTransparent =
    isHeroHeaderCandidate && heroAtTop && !isSearchPanelOpen;

  const routeKey = `${pathname}?${queryString}`;
  const urlSearchQuery = new URLSearchParams(queryString).get('q') ?? '';
  const [inPageSearchQuery, setInPageSearchQuery] = useState(urlSearchQuery);
  const [prevUrlSearchQuery, setPrevUrlSearchQuery] = useState(urlSearchQuery);
  if (prevUrlSearchQuery !== urlSearchQuery) {
    setPrevUrlSearchQuery(urlSearchQuery);
    setInPageSearchQuery(urlSearchQuery);
  }

  // 路由变化时收起搜索面板与 AI 弹窗
  const [prevRouteKey, setPrevRouteKey] = useState(routeKey);
  if (prevRouteKey !== routeKey) {
    setPrevRouteKey(routeKey);
    setIsSearchPanelOpen(false);
    setIsAiModalOpen(false);
  }

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleInPageSearch = (event: Event) => {
      const next =
        (event as CustomEvent<SearchQueryChangeDetail>).detail?.query ?? '';
      setInPageSearchQuery(next);
    };
    const handlePopState = () => {
      if (window.location.pathname !== '/search') return;
      setInPageSearchQuery(
        new URLSearchParams(window.location.search).get('q') ?? '',
      );
    };
    window.addEventListener(SEARCH_QUERY_CHANGE_EVENT, handleInPageSearch);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener(SEARCH_QUERY_CHANGE_EVENT, handleInPageSearch);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const handleSearchClick = useCallback(() => {
    router.push('/search');
  }, [router]);

  const headerGeometry = `left-0 right-0 ${
    theater || guest ? '' : SIDEBAR_OFFSET_CLASS
  }`;

  const historyVariant = theater
    ? 'dark'
    : heroHeaderTransparent
      ? 'hero'
      : 'light';

  const mobileSearchButtonClass = theater
    ? 'p-2 text-white/70 transition-colors hover:text-white md:hidden'
    : `p-2 text-[#5c626c] transition-colors hover:text-[#111214] md:hidden ${
        heroHeaderTransparent
          ? 'dark:text-white/75 dark:hover:text-white'
          : 'dark:text-[#9aa0ab] dark:hover:text-[#f5f7fc]'
      }`;

  return (
    <>
      <header
        className={`fixed top-0 z-50 shadow-none transition-all duration-300 ${headerGeometry} ${
          theater
            ? 'border-b border-white/5 bg-[#101012]/[0.96]'
            : heroHeaderTransparent
              ? 'header-clear'
              : 'header-glass'
        }`}
        // backdrop-filter 需内联：Turbopack 的 CSS 管道会剥离样式表里的该声明
        style={
          heroHeaderTransparent
            ? undefined
            : {
                backdropFilter: 'blur(18px) saturate(130%)',
                WebkitBackdropFilter: 'blur(18px) saturate(130%)',
              }
        }
      >
        <div className='relative h-16 px-3 lg:px-6'>
          <div className='flex h-full items-center gap-3'>
            <div
              className={`flex-shrink-0 ${theater || guest ? '' : 'md:hidden'}`}
            >
              <Logo />
            </div>

            {theater && !guest && (
              <HeaderTheaterNav
                activePath={activePath}
                menuItems={menuItems}
                resetSignal={routeKey}
              />
            )}

            <div
              className={
                theater
                  ? 'hidden shrink-0 items-center gap-2 md:flex'
                  : 'hidden min-w-0 flex-1 items-center gap-2.5 md:ml-24 md:flex'
              }
            >
              <HeaderSearchBar
                theater={theater}
                guest={guest}
                initialQuery={
                  pathname === '/search' ? inPageSearchQuery : urlSearchQuery
                }
                isSearchPanelOpen={isSearchPanelOpen}
                onSearchPanelOpenChange={setIsSearchPanelOpen}
              />

              {showHeaderAiAssistant && (
                <AIRecommendButton
                  onClick={handleOpenAiModal}
                  aria-haspopup='dialog'
                >
                  <span className={theater ? 'hidden xl:inline' : ''}>
                    爆米花
                  </span>
                </AIRecommendButton>
              )}
            </div>

            <div className='flex-1 md:hidden' />

            <div className='ml-auto flex flex-shrink-0 items-center gap-1.5 lg:gap-2'>
              <LineSelector dark={theater || heroHeaderTransparent} />
              {!guest ? (
                <>
                  <div className='hidden items-center gap-1.5 md:flex lg:gap-2'>
                    <div>
                      <HeaderHistoryPanel
                        variant={historyVariant}
                        showLabel={theater}
                      />
                    </div>
                  </div>

                  {showHeaderAiAssistant && (
                    <AIRecommendButton
                      onClick={handleOpenAiModal}
                      aria-haspopup='dialog'
                      className='h-9 w-9 md:hidden'
                    />
                  )}

                  <button
                    onClick={handleSearchClick}
                    aria-label='搜索'
                    className={mobileSearchButtonClass}
                  >
                    <Search className='h-4 w-4' />
                  </button>

                  <div>
                    <HeaderDirectMessages
                      variant={historyVariant}
                      showLabel={theater}
                    />
                  </div>

                  <div>
                    <UserMenu />
                  </div>
                </>
              ) : (
                <>
                  <button
                    onClick={handleSearchClick}
                    aria-label='搜索'
                    className={mobileSearchButtonClass}
                  >
                    <Search className='h-4 w-4' />
                  </button>
                  <div>
                    <HeaderHistoryPanel
                      guest
                      variant={historyVariant}
                      showLabel={theater}
                    />
                  </div>
                  <div>
                    <UserMenu guest={guest} />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {hasOpenedAiModal && showHeaderAiAssistant && (
        <HeaderAiAssistantModal
          isOpen={isAiModalOpen}
          onClose={() => setIsAiModalOpen(false)}
          currentPath={pathname || activePath}
        />
      )}
    </>
  );
};

export default Header;
