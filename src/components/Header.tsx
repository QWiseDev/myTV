'use client';

import {
  ChevronDown,
  Menu as MenuIcon,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { isPlayPagePath, saveProgressAndNavigate } from '@/lib/play-navigation';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';
import { isNavActive, useNavMenuItems } from '@/hooks/useNavMenus';

import HeaderHistoryPanel from './HeaderHistoryPanel';
import HeaderSearchPanel from './HeaderSearchPanel';
import Logo from './Logo';
import { UserMenu } from './UserMenu';

/** 剧场模式导航直显项数上限：其余菜单收进「更多」下拉 */
const THEATER_NAV_VISIBLE_COUNT = 6;

interface HeaderProps {
  activePath?: string;
  /** 剧场模式（播放页/直播页）：爱奇艺播放页式顶部横向导航（左侧栏仅用于浏览页） */
  theater?: boolean;
  /** 访客模式：即使客户端残留失效 cookie 也按未登录态渲染顶栏 */
  guest?: boolean;
  /** SSR 已校验登录态时透传，避免首屏顶栏布局跳动 */
  initialLoggedIn?: boolean;
}

/**
 * 顶部栏（爱奇艺式）：
 * - 默认（首页/浏览页）：左侧 SideNav 承担导航，顶部为居中搜索框 + 右侧操作区；
 * - 剧场模式（播放/直播页）：深色顶栏 + 横向导航（嵌入当前片名）+ 搜索框 + 右侧操作区，内容全宽；
 * - 移动端：Logo、搜索入口与汉堡下拉菜单。
 */
const Header = ({
  activePath = '/',
  theater = false,
  guest = false,
  initialLoggedIn = false,
}: HeaderProps) => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSearchPanelOpen, setIsSearchPanelOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [active, setActive] = useState(activePath);
  // 首页顶部透明 header（爱奇艺式）：banner 视频/横图从 header 底下透出
  const [heroAtTop, setHeroAtTop] = useState(true);

  const menuItems = useNavMenuItems();
  // 剧场模式导航切分：前 N 项直显，其余收进「更多」下拉（过滤逻辑与 theater nav 一致）
  const theaterFilteredItems = menuItems.filter(
    (item) => item.label !== '收藏夹',
  );
  const theaterNavItems = theaterFilteredItems.slice(
    0,
    THEATER_NAV_VISIBLE_COUNT,
  );
  const theaterMoreItems = theaterFilteredItems.slice(
    THEATER_NAV_VISIBLE_COUNT,
  );
  // 访客（未登录）：隐藏侧边栏与收藏夹等登录入口，保留搜索、本地历史与登录按钮
  const isLoggedIn = useIsLoggedIn(guest ? false : initialLoggedIn);
  const effectiveLoggedIn = !guest && isLoggedIn;

  // 剧场模式导航：前 N 项直显，剩余收进「更多」下拉（移动端汉堡菜单的桌面版）
  const [isTheaterMoreOpen, setIsTheaterMoreOpen] = useState(false);
  const theaterMoreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!isTheaterMoreOpen) return undefined;
    const handlePointerDown = (e: MouseEvent) => {
      if (!theaterMoreRef.current?.contains(e.target as Node)) {
        setIsTheaterMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [isTheaterMoreOpen]);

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
    isHeroHeaderCandidate &&
    heroAtTop &&
    !isSearchPanelOpen &&
    !isMobileMenuOpen;

  // 优先使用传入的 activePath，否则使用当前完整路径（含 query）
  useEffect(() => {
    if (activePath) {
      setActive(activePath);
      return;
    }
    const queryString = searchParams.toString();
    setActive(queryString ? `${pathname}?${queryString}` : pathname);
  }, [activePath, pathname, searchParams]);

  // 搜索框与 URL ?q= 保持同步（进入搜索页回显，离开后清空）
  useEffect(() => {
    setSearchQuery(searchParams.get('q') ?? '');
  }, [pathname, searchParams]);

  const runSearch = useCallback(() => {
    const query = searchQuery.trim();
    setIsSearchPanelOpen(false);
    router.push(query ? `/search?q=${encodeURIComponent(query)}` : '/search');
  }, [router, searchQuery]);

  const handleSearchClick = useCallback(() => {
    router.push('/search');
    setIsMobileMenuOpen(false);
  }, [router]);

  const handleNavLinkClick = (
    e: React.MouseEvent,
    href: string,
    onClick?: () => void,
  ) => {
    if (isPlayPagePath()) {
      e.preventDefault();
      e.stopPropagation();
      saveProgressAndNavigate(href);
      setIsMobileMenuOpen(false);
      return;
    }

    if (onClick) {
      e.preventDefault();
      onClick();
      setIsMobileMenuOpen(false);
    }
  };

  return (
    <header
      className={`fixed top-0 z-50 shadow-none transition-all duration-300 ${
        theater
          ? 'left-0 right-0 border-b border-white/5 bg-[#101012]/[0.96]'
          : heroHeaderTransparent
            ? // 首页渐变态：显式让出侧栏区（不依赖 left-0 与 md:left-[110px] 的类优先级竞争）
              `${
                effectiveLoggedIn ? 'right-0 md:left-[110px]' : 'left-0 right-0'
              } header-clear`
            : 'left-0 right-0 header-glass'
      } ${theater || !effectiveLoggedIn ? '' : 'md:left-[110px]'}`}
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
          {/* Logo：剧场模式全尺寸展示，否则桌面端位于左侧 SideNav（访客无侧边栏，顶栏展示 Logo） */}
          <div
            className={`flex-shrink-0 ${
              theater || !effectiveLoggedIn ? '' : 'md:hidden'
            }`}
          >
            <Logo />
          </div>

          {/* 剧场模式：顶部横向导航（爱奇艺播放页式：深色底浅字 + 嵌入当前播放片名） */}
          {theater && effectiveLoggedIn && (
            <nav
              className='hidden min-w-0 flex-1 items-center justify-center gap-0.5 px-1 md:flex lg:gap-1'
              style={{
                msOverflowStyle: 'none',
                scrollbarWidth: 'none',
              }}
            >
              {theaterNavItems.map((item) => {
                const isActive = isNavActive(active, item.href);
                const Icon = item.icon;

                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    data-active={isActive}
                    onClick={(e) =>
                      handleNavLinkClick(e, item.href, item.onClick)
                    }
                    className='group relative flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-xs font-medium transition-all duration-200 ease-out text-white/70 hover:bg-white/10 hover:text-white data-[active=true]:text-white data-[active=true]:font-semibold lg:px-2.5'
                  >
                    {/* 激活状态底部指示条 */}
                    {isActive && (
                      <div className='absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-[#00b84d]' />
                    )}

                    <div className='relative flex h-4 w-4 items-center justify-center rounded-md text-white/60 transition-colors duration-200 group-hover:text-white'>
                      <Icon className='h-3.5 w-3.5 transition-transform duration-200 group-hover:scale-110 group-active:scale-95 lg:h-4 lg:w-4' />
                    </div>

                    <span className='relative font-medium tracking-wide'>
                      {item.label}
                    </span>
                  </Link>
                );
              })}

              {/* 更多下拉：收纳剩余菜单（移动端汉堡菜单的桌面版） */}
              {theaterMoreItems.length > 0 && (
                <div ref={theaterMoreRef} className='relative shrink-0'>
                  <button
                    type='button'
                    onClick={() => setIsTheaterMoreOpen(!isTheaterMoreOpen)}
                    className='flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-1.5 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white lg:px-2.5'
                  >
                    更多
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-200 ${
                        isTheaterMoreOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isTheaterMoreOpen && (
                    <div className='absolute right-0 top-full z-[600] mt-1 w-44 overflow-hidden rounded-lg border border-white/10 bg-[#1c1d21]/[0.97] py-1 shadow-xl shadow-black/40 backdrop-blur-xl'>
                      {theaterMoreItems.map((item) => {
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.label}
                            href={item.href}
                            data-active={isNavActive(active, item.href)}
                            onClick={(e) => {
                              setIsTheaterMoreOpen(false);
                              handleNavLinkClick(e, item.href, item.onClick);
                            }}
                            className='flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white data-[active=true]:text-[#00d157]'
                          >
                            <Icon className='h-4 w-4' />
                            <span>{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </nav>
          )}

          {/* 桌面端爱奇艺式搜索框（剧场模式收窄与横向导航并排；访客也开放，限访客源） */}
          {(effectiveLoggedIn || guest) && (
            <form
              role='search'
              onSubmit={(e) => {
                e.preventDefault();
                runSearch();
              }}
              data-search-panel-root
              className={
                theater
                  ? 'relative hidden w-[280px] shrink-0 md:block lg:w-[380px]'
                  : 'relative hidden w-full max-w-[500px] shrink-0 md:ml-24 md:block'
              }
            >
              {/* 爱奇艺官网搜索框：左侧筛选按钮 + 输入区 + 剧场模式绿色搜索按钮 */}
              <div className='flex h-9 w-full items-center rounded-lg border border-white/30 bg-black/40 transition-colors focus-within:border-white/60 dark:border-white/30 dark:bg-black/40 dark:focus-within:border-white/60'>
                {/* 筛选按钮（爱奇艺式：位于输入框左侧，点击展开站点/分类筛选弹层） */}
                <button
                  type='button'
                  onClick={() => setIsSearchPanelOpen(true)}
                  aria-label='筛选'
                  className='flex h-[34px] shrink-0 items-center gap-1.5 rounded-l-[7px] px-3 text-sm font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white'
                >
                  <SlidersHorizontal className='h-4 w-4' />
                  筛选
                </button>
                <span className='h-4 w-px shrink-0 bg-white/25' />
                <input
                  type='text'
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => setIsSearchPanelOpen(true)}
                  onClick={() => setIsSearchPanelOpen(true)}
                  placeholder='搜索你想看的影视内容'
                  aria-label='搜索'
                  autoComplete='off'
                  className='min-w-0 flex-1 rounded-none border-0 bg-transparent px-3 text-sm text-[#f5f7fc] shadow-none outline-none placeholder:text-white/60 focus:border-transparent focus:shadow-none focus:ring-0 dark:text-[#f5f7fc] dark:placeholder:text-white/60'
                />
                {/* 剧场模式绿色搜索按钮（爱奇艺播放页式） */}
                {theater && (
                  <button
                    type='submit'
                    aria-label='搜索'
                    className='flex h-[34px] w-11 shrink-0 cursor-pointer items-center justify-center rounded-r-[7px] bg-[#00b84d] text-white transition-colors hover:bg-[#009940]'
                  >
                    <Search className='h-4 w-4' />
                  </button>
                )}
              </div>

              {/* 聚焦弹层：搜索历史 + 片源分类榜单（爱奇艺式） */}
              <HeaderSearchPanel
                open={isSearchPanelOpen}
                onClose={() => setIsSearchPanelOpen(false)}
              />
            </form>
          )}

          {/* 移动端占位，保持右侧贴齐 */}
          <div className='flex-1 md:hidden' />

          {/* 右侧功能区 */}
          <div className='ml-auto flex flex-shrink-0 items-center gap-1.5 lg:gap-2'>
            {effectiveLoggedIn ? (
              <>
                {/* 桌面端显示历史/在追入口和用户菜单 */}
                <div className='hidden items-center gap-1.5 md:flex lg:gap-2'>
                  <div>
                    {/* 爱奇艺式历史入口：hover 出历史/在追双 tab 面板 */}
                    <HeaderHistoryPanel
                      variant={
                        theater
                          ? 'dark'
                          : heroHeaderTransparent
                            ? 'hero'
                            : 'light'
                      }
                      showLabel={theater}
                    />
                  </div>
                  <div>
                    <UserMenu />
                  </div>
                </div>

                {/* 移动端搜索入口 */}
                <button
                  onClick={handleSearchClick}
                  aria-label='搜索'
                  className={
                    theater
                      ? 'p-2 text-white/70 transition-colors hover:text-white md:hidden'
                      : `p-2 text-[#5c626c] transition-colors hover:text-[#111214] md:hidden ${
                          heroHeaderTransparent
                            ? 'dark:text-white/75 dark:hover:text-white'
                            : 'dark:text-[#9aa0ab] dark:hover:text-[#f5f7fc]'
                        }`
                  }
                >
                  <Search className='h-4 w-4' />
                </button>

                {/* 移动端汉堡菜单（登录态） */}
                <button
                  onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                  className={
                    theater
                      ? 'p-2 text-white/70 transition-colors hover:text-white md:hidden'
                      : `p-2 text-[#5c626c] transition-colors hover:text-[#111214] md:hidden ${
                          heroHeaderTransparent
                            ? 'dark:text-white/75 dark:hover:text-white'
                            : 'dark:text-[#9aa0ab] dark:hover:text-[#f5f7fc]'
                        }`
                  }
                >
                  {isMobileMenuOpen ? (
                    <X className='h-4 w-4 transition-transform duration-300 rotate-90' />
                  ) : (
                    <MenuIcon className='h-4 w-4 transition-transform duration-300' />
                  )}
                </button>
              </>
            ) : (
              /* 访客（桌面 + 移动端统一单份 DOM）：移动端搜索 + 本地历史入口 + 登录按钮 */
              <>
                <button
                  onClick={handleSearchClick}
                  aria-label='搜索'
                  className={
                    theater
                      ? 'p-2 text-white/70 transition-colors hover:text-white md:hidden'
                      : `p-2 text-[#5c626c] transition-colors hover:text-[#111214] md:hidden ${
                          heroHeaderTransparent
                            ? 'dark:text-white/75 dark:hover:text-white'
                            : 'dark:text-[#9aa0ab] dark:hover:text-[#f5f7fc]'
                        }`
                  }
                >
                  <Search className='h-4 w-4' />
                </button>
                <div>
                  <HeaderHistoryPanel
                    guest
                    variant={
                      theater
                        ? 'dark'
                        : heroHeaderTransparent
                          ? 'hero'
                          : 'light'
                    }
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

      {/* 移动端菜单下拉 */}
      {isMobileMenuOpen && effectiveLoggedIn && (
        <div
          className='absolute left-0 right-0 top-full bg-[#ffffff]/96 shadow-sm backdrop-blur-xl dark:bg-[#111214]/96 md:hidden'
          style={{
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
          }}
        >
          <nav className='space-y-1 px-4 py-2'>
            {menuItems.map((item) => {
              const isActive = isNavActive(active, item.href);
              const Icon = item.icon;

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  onClick={(e) =>
                    handleNavLinkClick(e, item.href, item.onClick)
                  }
                  data-active={isActive}
                  className='group flex items-center gap-3 rounded-md px-3 py-2 text-sm text-[#2c2c2c] transition-all duration-200 hover:bg-[#eef0f4] data-[active=true]:bg-[#e6f9ef] data-[active=true]:text-[#009940] dark:text-[#d5d9e0] dark:hover:bg-[#292c33] dark:data-[active=true]:bg-[#172e25] dark:data-[active=true]:text-[#57e07a]'
                >
                  <Icon className='h-4 w-4 text-[#5c626c] group-hover:text-[#009940] data-[active=true]:text-[#009940] dark:text-[#9aa0ab] dark:group-hover:text-[#57e07a] dark:data-[active=true]:text-[#57e07a]' />
                  <span>{item.label}</span>
                </Link>
              );
            })}

            {/* 移动端用户菜单 */}
            <div className='flex items-center gap-2 pt-2'>
              <UserMenu guest={guest} />
            </div>
          </nav>
        </div>
      )}
    </header>
  );
};

export default Header;
