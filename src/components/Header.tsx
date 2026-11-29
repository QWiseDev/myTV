'use client';

import {
  History,
  Menu as MenuIcon,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { openLoginModal } from '@/lib/login-modal';
import { isPlayPagePath, saveProgressAndNavigate } from '@/lib/play-navigation';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';
import { isNavActive, useNavMenuItems } from '@/hooks/useNavMenus';

import HeaderHistoryPanel from './HeaderHistoryPanel';
import HeaderSearchPanel from './HeaderSearchPanel';
import Logo from './Logo';
import { UserMenu } from './UserMenu';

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
 * - 剧场模式（播放/直播页）：顶部横向导航，内容全宽；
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
  // 访客点击历史/在追入口的登录引导弹窗
  const [guestAuthHintOpen, setGuestAuthHintOpen] = useState(false);
  const closeGuestAuthHint = useCallback(() => setGuestAuthHintOpen(false), []);
  // 首页顶部透明 header（爱奇艺式）：banner 视频从 header 底下透出
  const [heroAtTop, setHeroAtTop] = useState(true);
  const [headerHovered, setHeaderHovered] = useState(false);

  const menuItems = useNavMenuItems();
  // 访客（未登录）：隐藏导航、搜索与收藏夹等登录入口，只留 Logo 和登录按钮
  const isLoggedIn = useIsLoggedIn(guest ? false : initialLoggedIn);
  const effectiveLoggedIn = !guest && isLoggedIn;

  // 仅首页（非剧场模式、登录态）启用「顶部透明」行为；滚动离开顶部即恢复毛玻璃
  const isHeroHeaderCandidate =
    !theater && effectiveLoggedIn && pathname === '/';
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
    !headerHovered &&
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
      onMouseEnter={() => setHeaderHovered(true)}
      onMouseLeave={() => setHeaderHovered(false)}
      onFocusCapture={() => setHeaderHovered(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setHeaderHovered(false);
        }
      }}
      className={`fixed left-0 right-0 top-0 z-50 shadow-none transition-all duration-300 ${
        heroHeaderTransparent ? 'header-clear' : 'header-glass'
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

          {/* 剧场模式：顶部横向导航（爱奇艺播放页式，与旧版顶栏一致） */}
          {theater && effectiveLoggedIn && (
            <nav
              className='hidden min-w-0 flex-1 items-center justify-center gap-0.5 px-1 md:flex lg:gap-1'
              style={{
                msOverflowStyle: 'none',
                scrollbarWidth: 'none',
              }}
            >
              {menuItems
                .filter((item) => item.label !== '收藏夹')
                .map((item) => {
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
                      className='group relative flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-xs font-medium transition-all duration-200 ease-out text-[#2c2c2c] hover:bg-[#eef0f4] hover:text-[#111214] data-[active=true]:bg-[#e6f9ef] data-[active=true]:text-[#009940] dark:text-[#d5d9e0] dark:hover:bg-[#292c33] dark:hover:text-[#f5f7fc] dark:data-[active=true]:bg-[#172e25] dark:data-[active=true]:text-[#57e07a] lg:px-2.5'
                    >
                      {/* 激活状态底部指示条 */}
                      {isActive && (
                        <div className='absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-[#009940] transition-all duration-200 dark:bg-[#00d157]' />
                      )}

                      <div className='relative flex h-4 w-4 items-center justify-center rounded-md text-[#5c626c] transition-colors duration-200 group-hover:bg-[#e6f9ef]/60 group-hover:text-[#009940] dark:text-[#9aa0ab] dark:group-hover:bg-[#172e25]/60 dark:group-hover:text-[#57e07a] dark:data-[active=true]:text-[#57e07a]'>
                        <Icon className='h-3.5 w-3.5 transition-transform duration-200 group-hover:scale-110 group-active:scale-95 lg:h-4 lg:w-4' />
                      </div>

                      <span className='relative font-medium tracking-wide'>
                        {item.label}
                      </span>

                      {/* 激活状态光晕 */}
                      {isActive && (
                        <div className='absolute inset-0 -z-10 rounded-md bg-[#009940] opacity-10 dark:bg-[#00d157]' />
                      )}
                    </Link>
                  );
                })}
            </nav>
          )}

          {/* 桌面端爱奇艺式搜索框（剧场模式隐藏，为横向导航让位；访客也开放，限访客源） */}
          {(effectiveLoggedIn || guest) && (
            <form
              role='search'
              onSubmit={(e) => {
                e.preventDefault();
                runSearch();
              }}
              data-search-panel-root
              className={`relative w-full max-w-[500px] md:ml-24 ${
                theater ? 'hidden' : 'hidden md:block'
              }`}
            >
              {/* 爱奇艺官网搜索框：左侧筛选按钮 + 输入区 + 内嵌搜索按钮 */}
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
                <button
                  type='submit'
                  className='flex h-[34px] shrink-0 items-center gap-1.5 rounded-r-[7px] bg-white/10 px-4 text-sm font-medium text-white transition-colors hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00b84d]'
                >
                  <Search className='h-4 w-4' />
                  搜索
                </button>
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
            {effectiveLoggedIn || guest ? (
              <>
                {/* 桌面端显示历史/在追入口和用户菜单（访客：历史入口点击弹登录引导） */}
                <div className='hidden items-center gap-1.5 md:flex lg:gap-2'>
                  <div className='rounded-md border border-[#e5e8ee] bg-[#eef0f4]/70 p-1 backdrop-blur-sm dark:border-[#3a3d44] dark:bg-[#292c33]/70'>
                    {/* 爱奇艺式历史入口：hover 出历史/在追双 tab 面板 */}
                    <HeaderHistoryPanel
                      guest={guest}
                      onGuestTrigger={() => setGuestAuthHintOpen(true)}
                    />
                  </div>
                  <div className='rounded-md border border-[#e5e8ee] bg-[#eef0f4]/70 p-1 backdrop-blur-sm dark:border-[#3a3d44] dark:bg-[#292c33]/70'>
                    <UserMenu guest={guest} />
                  </div>
                </div>

                {/* 移动端搜索入口 */}
                <button
                  onClick={handleSearchClick}
                  aria-label='搜索'
                  className='rounded-md border border-[#e5e8ee] p-2 text-[#5c626c] backdrop-blur-sm transition-all duration-300 hover:bg-[#eef0f4] hover:text-[#111214] dark:border-[#3a3d44] dark:text-[#9aa0ab] dark:hover:bg-[#292c33] dark:hover:text-[#f5f7fc] md:hidden'
                >
                  <Search className='h-4 w-4' />
                </button>

                {/* 移动端汉堡菜单 */}
                <button
                  onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                  className='rounded-md border border-[#e5e8ee] p-2 text-[#5c626c] backdrop-blur-sm transition-all duration-300 hover:bg-[#eef0f4] hover:text-[#111214] dark:border-[#3a3d44] dark:text-[#9aa0ab] dark:hover:bg-[#292c33] dark:hover:text-[#f5f7fc] md:hidden'
                >
                  {isMobileMenuOpen ? (
                    <X className='h-4 w-4 transition-transform duration-300 rotate-90' />
                  ) : (
                    <MenuIcon className='h-4 w-4 transition-transform duration-300' />
                  )}
                </button>
              </>
            ) : (
              /* 登录态兜底分支：仅用户菜单 */
              <div className='rounded-md border border-[#e5e8ee] bg-[#eef0f4]/70 p-1 backdrop-blur-sm dark:border-[#3a3d44] dark:bg-[#292c33]/70'>
                <UserMenu guest={guest} />
              </div>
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

      {/* 访客历史/在追入口的登录引导弹窗（z-index 遵循 600+ 浮层约定） */}
      {guestAuthHintOpen && (
        <div
          className='fixed inset-0 z-[600] flex items-center justify-center bg-black/60 p-4'
          onClick={closeGuestAuthHint}
        >
          <div
            className='w-full max-w-sm rounded-2xl border border-white/10 bg-[#1c1d21] p-6 text-center shadow-2xl shadow-black/50'
            onClick={(e) => e.stopPropagation()}
          >
            <div className='mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[#00b84d]/15'>
              <History className='h-7 w-7 text-[#00b84d]' />
            </div>
            <h3 className='text-base font-semibold text-white'>
              登录后查看完整记录
            </h3>
            <p className='mt-2 text-sm leading-relaxed text-white/60'>
              登录后即可查看完整观看历史与在追内容， 并自动同步播放进度
            </p>
            <div className='mt-5 flex items-center justify-center gap-3'>
              <button
                type='button'
                onClick={closeGuestAuthHint}
                className='rounded-full border border-white/20 px-5 py-2 text-sm text-white/80 transition-colors hover:bg-white/10 hover:text-white'
              >
                暂不
              </button>
              <button
                type='button'
                onClick={() => {
                  closeGuestAuthHint();
                  openLoginModal();
                }}
                className='rounded-full bg-[#00b84d] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#009940]'
              >
                立即登录
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};

export default Header;
