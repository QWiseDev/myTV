'use client';

import { ChevronDown, Filter, Search, Sparkles } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { SIDEBAR_OFFSET_CLASS } from '@/lib/constants/layout';
import { isPlayPagePath, saveProgressAndNavigate } from '@/lib/play-navigation';
import { useAiRecommendStatus } from '@/hooks/useAiRecommendStatus';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';
import { isNavActive, useNavMenuItems } from '@/hooks/useNavMenus';

import HeaderHistoryPanel from './HeaderHistoryPanel';
import HeaderSearchPanel from './HeaderSearchPanel';
import IqiyiSearchIcon from './icons/IqiyiSearchIcon';
import Logo from './Logo';
import { UserMenu } from './UserMenu';

const HeaderAiAssistantModal = dynamic(
  () => import('./HeaderAiAssistantModal'),
  { ssr: false },
);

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
 * - 移动端：Logo 左上、搜索入口与右上角用户头像（导航走底部栏）。
 * 三种形态共享同一份定位几何（headerGeometry），只差底色皮肤与内容。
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
  const [isSearchPanelOpen, setIsSearchPanelOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // 爱奇艺式搜索框热词轮播：豆瓣热门片名，5s 淡入淡出（失败静默降级为静态 placeholder）
  const [hotKeywords, setHotKeywords] = useState<string[]>([]);
  const [hotIndex, setHotIndex] = useState(0);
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

  // 头部 AI 助手弹窗（播放页自带专属侧栏 AI 助手，不在顶栏重复挂载）
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [hasOpenedAiModal, setHasOpenedAiModal] = useState(false);
  const isPlayPage = pathname === '/play' || activePath === '/play';
  const aiEnabled = useAiRecommendStatus({
    enabled: effectiveLoggedIn && !isPlayPage,
  });
  const showHeaderAiAssistant = effectiveLoggedIn && !isPlayPage && aiEnabled;

  const handleOpenAiModal = useCallback(() => {
    setIsSearchPanelOpen(false);
    setHasOpenedAiModal(true);
    setIsAiModalOpen(true);
  }, []);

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
    isHeroHeaderCandidate && heroAtTop && !isSearchPanelOpen;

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

  // 爱奇艺式热词轮播：拉取豆瓣热门片名（仅登录/访客首页搜索框展示一次数据）
  useEffect(() => {
    if (theater || !(effectiveLoggedIn || guest)) return;
    let cancelled = false;
    fetch('/api/douban?type=movie&tag=热门&pageSize=6')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { list?: Array<{ title?: string }> } | null) => {
        if (cancelled || !data?.list?.length) return;
        const titles = data.list
          .map((item) => item.title?.trim())
          .filter((t): t is string => !!t)
          .slice(0, 6);
        if (titles.length) setHotKeywords(titles);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [theater, effectiveLoggedIn, guest]);

  // 5s 轮播推进（复用 animate-fade-in 做切换淡入）
  useEffect(() => {
    if (hotKeywords.length < 2) return;
    const timer = setInterval(
      () => setHotIndex((i) => (i + 1) % hotKeywords.length),
      5000,
    );
    return () => clearInterval(timer);
  }, [hotKeywords]);

  const runSearch = useCallback(() => {
    const query = searchQuery.trim();
    setIsSearchPanelOpen(false);
    router.push(query ? `/search?q=${encodeURIComponent(query)}` : '/search');
  }, [router, searchQuery]);

  const handleSearchClick = useCallback(() => {
    router.push('/search');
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
      return;
    }

    if (onClick) {
      e.preventDefault();
      onClick();
    }
  };

  // 定位几何唯一来源：全宽 + 登录非剧场桌面让出侧栏。
  // 三个形态（剧场/首页渐变/毛玻璃）只差底色皮肤，几何绝不各写各的——
  // 固定定位缺 left-0 会收缩右锚，曾在登录态移动端首页把 Logo 推到屏幕中部
  const headerGeometry = `left-0 right-0 ${
    theater || !effectiveLoggedIn ? '' : SIDEBAR_OFFSET_CLASS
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

            {/* 桌面端爱奇艺式搜索框 + AI 助手入口（剧场模式收窄与横向导航并排；访客仅开放搜索，限访客源） */}
            {(effectiveLoggedIn || guest) && (
              <div
                className={
                  theater
                    ? 'hidden shrink-0 items-center gap-2 md:flex'
                    : 'hidden min-w-0 flex-1 items-center gap-2.5 md:ml-24 md:flex'
                }
              >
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
                  {/* 爱奇艺官网搜索框（1920 实测复刻）：框内左「筛选」76px 分隔区 +
                  热词轮播 placeholder + 右端绿色搜索按钮 */}
                  <div className='flex h-9 w-full items-center rounded-lg border border-white/30 bg-black/40 transition-colors focus-within:border-white/60 dark:border-white/30 dark:bg-black/40 dark:focus-within:border-white/60'>
                    {/* 筛选按钮（爱奇艺式：框内左侧 76px 定宽区，绿漏斗 + 白/60 常规字重） */}
                    <button
                      type='button'
                      onClick={() => setIsSearchPanelOpen(true)}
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
                      onFocus={() => setIsSearchPanelOpen(true)}
                      onClick={() => setIsSearchPanelOpen(true)}
                      placeholder={
                        hotKeywords.length ? '' : '搜索你想看的影视内容'
                      }
                      aria-label='搜索'
                      autoComplete='off'
                      className='min-w-0 flex-1 rounded-none border-0 bg-transparent px-3 text-sm text-[#f5f7fc] shadow-none outline-none placeholder:text-white/60 focus:border-transparent focus:shadow-none focus:ring-0 dark:text-[#f5f7fc] dark:placeholder:text-white/60'
                    />
                    {/* 爱奇艺式热词轮播：无输入时覆盖 placeholder 位置，点击即搜 */}
                    {!searchQuery && hotKeywords.length > 0 && (
                      <button
                        type='button'
                        onClick={() => {
                          const word =
                            hotKeywords[hotIndex % hotKeywords.length];
                          setSearchQuery(word);
                          setIsSearchPanelOpen(false);
                          router.push(`/search?q=${encodeURIComponent(word)}`);
                        }}
                        aria-label={`搜索热词 ${hotKeywords[hotIndex % hotKeywords.length]}`}
                        className='pointer-events-auto absolute left-[76px] right-[82px] top-1/2 flex -translate-y-1/2 items-center gap-1.5 overflow-hidden'
                      >
                        <span
                          key={hotIndex}
                          className='animate-fade-in truncate text-sm text-white/60'
                        >
                          {hotKeywords[hotIndex % hotKeywords.length]}
                        </span>
                        <span className='shrink-0 rounded-[3px] border border-[#ff8c1a]/80 px-1 text-[10px] leading-4 text-[#ff8c1a]'>
                          热
                        </span>
                      </button>
                    )}
                    {/* 右端搜索按钮：首页爱奇艺式绿字；剧场模式保持绿底块（播放页式） */}
                    {theater ? (
                      <button
                        type='submit'
                        aria-label='搜索'
                        className='flex h-[34px] w-11 shrink-0 cursor-pointer items-center justify-center rounded-r-[7px] bg-[#00b84d] text-white transition-colors hover:bg-[#009940]'
                      >
                        <Search className='h-4 w-4' />
                      </button>
                    ) : (
                      /* 爱奇艺实测：82×34 白/10 半透明底、24px 原版白 icon + 16px 白字，贴右缘圆角 */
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

                  {/* 聚焦弹层：搜索历史 + 片源分类榜单（爱奇艺式） */}
                  <HeaderSearchPanel
                    open={isSearchPanelOpen}
                    onClose={() => setIsSearchPanelOpen(false)}
                  />
                </form>

                {showHeaderAiAssistant && (
                  <button
                    type='button'
                    onClick={handleOpenAiModal}
                    aria-label='爆米花 · 追剧搭子'
                    title='爆米花 · 你的追剧搭子'
                    className={`flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-all ${
                      theater
                        ? 'border-[#57e07a]/35 bg-[#00b84d]/20 text-[#57e07a] hover:border-[#57e07a]/60 hover:bg-[#00b84d] hover:text-white'
                        : heroHeaderTransparent
                          ? 'border-[#00b84d]/45 bg-[#00b84d]/15 text-[#009940] backdrop-blur-sm hover:border-[#00b84d] hover:bg-[#00b84d] hover:text-white dark:border-[#57e07a]/40 dark:bg-black/40 dark:text-[#57e07a] dark:hover:border-[#00b84d] dark:hover:bg-[#00b84d] dark:hover:text-white'
                          : 'border-[#00b84d]/40 bg-[#00b84d]/10 text-[#009940] hover:border-[#00b84d] hover:bg-[#00b84d] hover:text-white dark:border-[#57e07a]/35 dark:bg-[#00b84d]/15 dark:text-[#57e07a] dark:hover:border-[#00b84d] dark:hover:bg-[#00b84d] dark:hover:text-white'
                    }`}
                  >
                    <Sparkles className='h-4 w-4 shrink-0' />
                    <span className={theater ? 'hidden xl:inline' : ''}>
                      爆米花
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* 移动端占位，保持右侧贴齐 */}
            <div className='flex-1 md:hidden' />

            {/* 右侧功能区 */}
            <div className='ml-auto flex flex-shrink-0 items-center gap-1.5 lg:gap-2'>
              {effectiveLoggedIn ? (
                <>
                  {/* 桌面端历史/在追入口（移动端不展示，导航走底部栏） */}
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
                  </div>

                  {/* 移动端爆米花入口（紧邻移动端搜索按钮） */}
                  {showHeaderAiAssistant && (
                    <button
                      type='button'
                      onClick={handleOpenAiModal}
                      aria-label='爆米花 · 追剧搭子'
                      title='爆米花 · 你的追剧搭子'
                      className={
                        theater
                          ? 'p-2 text-[#57e07a] transition-colors hover:text-white md:hidden'
                          : 'p-2 text-[#009940] transition-colors hover:text-[#00b84d] dark:text-[#57e07a] dark:hover:text-white md:hidden'
                      }
                    >
                      <Sparkles className='h-4 w-4' />
                    </button>
                  )}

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

                  {/* 用户菜单：PC/移动统一右上角头像入口（移动端不再设汉堡下拉，导航走底部栏） */}
                  <div>
                    <UserMenu />
                  </div>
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
