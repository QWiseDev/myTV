'use client';

import { Suspense } from 'react';

import {
  SIDEBAR_OFFSET_CLASS,
  SIDEBAR_PADDING_CLASS,
} from '@/lib/constants/layout';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';

import Header from './Header';
import MobileBottomNav from './MobileBottomNav';
import SideNav from './SideNav';

interface PageLayoutProps {
  children: React.ReactNode;
  activePath?: string;
  disableMobilePadding?: boolean;
  fullWidth?: boolean;
  /** 剧场模式（播放页/直播页）：内容顶满导航栏，md 及以上锁视口高度不可滚动 */
  theater?: boolean;
  /** 隐藏移动端顶栏（仅短视频页使用：底部导航已承担导航），md 及以上不受影响 */
  hideMobileHeader?: boolean;
  /** 访客模式：由 SSR 明确判定未登录时强制关闭登录导航，防止残留失效 cookie 导致菜单回流 */
  guest?: boolean;
  /** SSR 已校验登录态时透传 true，避免首屏先按未登录渲染再右移 md:pl-[110px] 造成 CLS */
  initialLoggedIn?: boolean;
}

const PageLayout = ({
  children,
  activePath = '/',
  disableMobilePadding = false,
  fullWidth = false,
  theater = false,
  hideMobileHeader = false,
  guest = false,
  initialLoggedIn = false,
}: PageLayoutProps) => {
  // 访客（未登录）：隐藏全部导航入口
  const isLoggedIn = useIsLoggedIn(guest ? false : initialLoggedIn);
  const showChrome = !guest && isLoggedIn;

  return (
    <div className='w-full min-h-screen'>
      {/*
        爱奇艺式布局：左侧导航栏仅用于首页/浏览页（md+ 展示）；
        剧场模式（播放页/直播页）沿用爱奇艺播放页式顶部导航，内容全宽
      */}
      {showChrome && !theater && (
        <Suspense fallback={null}>
          <SideNav activePath={activePath} />
        </Suspense>
      )}

      {/* 顶栏：hideMobileHeader 时移动端隐藏（底部导航承担导航），md 及以上正常展示 */}
      <div className={hideMobileHeader ? 'hidden md:block' : ''}>
        <Suspense
          fallback={
            <header
              className={`fixed left-0 right-0 top-0 z-50 border-b border-[#e5e8ee] bg-[#ffffff]/92 backdrop-blur-xl dark:border-[#3a3d44] dark:bg-[#111214]/92 ${
                theater || guest ? '' : SIDEBAR_OFFSET_CLASS
              }`}
            >
              <div className='relative h-16 px-3 lg:px-6'>
                <div className='flex h-full max-w-full items-center justify-between mx-auto'>
                  <div className='flex items-center gap-2'>
                    <div className='h-2.5 w-2.5 animate-pulse rounded-full bg-[#e5e8ee] dark:bg-[#3a3d44]' />
                    <div className='h-6 w-24 animate-pulse rounded bg-[#e5e8ee] dark:bg-[#3a3d44]' />
                  </div>
                  <div className='flex items-center gap-2'>
                    <div className='h-8 w-20 animate-pulse rounded-md bg-[#e5e8ee] dark:bg-[#3a3d44]' />
                    <div className='h-8 w-8 animate-pulse rounded-md bg-[#e5e8ee] dark:bg-[#3a3d44]' />
                  </div>
                </div>
              </div>
            </header>
          }
        >
          <Header
            activePath={activePath}
            theater={theater}
            guest={guest}
            initialLoggedIn={initialLoggedIn}
          />
        </Suspense>
      </div>

      <main
        className={`flex-1 transition-all duration-300 ${
          hideMobileHeader
            ? 'pt-[env(safe-area-inset-top)] md:pt-[calc(4rem+env(safe-area-inset-top))]'
            : 'pt-[calc(4rem+env(safe-area-inset-top))]'
        } ${
          theater || !showChrome ? '' : SIDEBAR_PADDING_CLASS
        } ${disableMobilePadding || !showChrome ? 'mb-0' : 'mb-14 md:mb-0'} ${
          theater ? 'md:h-screen md:overflow-hidden' : ''
        }`}
        style={{
          paddingBottom:
            disableMobilePadding || theater
              ? 0
              : 'calc(3.5rem + env(safe-area-inset-bottom))',
        }}
      >
        <div
          className={`transition-all duration-300 ${
            disableMobilePadding || theater
              ? 'py-0 h-full'
              : 'pt-1 pb-4 lg:pt-1.5 lg:pb-6'
          } ${fullWidth || theater ? 'w-full px-0' : 'w-full px-2 lg:px-3'}`}
        >
          {children}
        </div>
      </main>

      {showChrome && (
        <div className={`md:hidden ${disableMobilePadding ? 'hidden' : ''}`}>
          <MobileBottomNav activePath={activePath} />
        </div>
      )}
    </div>
  );
};

export default PageLayout;
