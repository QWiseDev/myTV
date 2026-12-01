'use client';

import { usePathname, useSearchParams } from 'next/navigation';

import { SIDEBAR_PADDING_CLASS } from '@/lib/constants/layout';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';
import { useNavMenuItems } from '@/hooks/useNavMenus';

import Header from './Header';
import MobileBottomNav from './MobileBottomNav';
import SideNav from './SideNav';

interface PageLayoutProps {
  children: React.ReactNode;
  initialLoggedIn: boolean;
}

const PageLayout = ({ children, initialLoggedIn }: PageLayoutProps) => {
  const pathname = usePathname();
  const params = useSearchParams();
  const isLoggedIn = useIsLoggedIn(initialLoggedIn) && initialLoggedIn;
  const menuItems = useNavMenuItems(isLoggedIn);
  const hideMobileHeader = pathname === '/shortvideo';
  const theater =
    hideMobileHeader || pathname === '/live' || pathname === '/play';
  let activePath = pathname;
  if (pathname === '/douban') {
    activePath += `?type=${params.get('type') || 'movie'}`;
  } else if (
    pathname === '/source-browser' &&
    params.get('group') === 'adult'
  ) {
    activePath += '?group=adult';
  }

  return (
    <div className='w-full min-h-screen'>
      {/*
        爱奇艺式布局：左侧导航栏仅用于首页/浏览页（md+ 展示）；
        剧场模式（播放页/直播页）沿用爱奇艺播放页式顶部导航，内容全宽
      */}
      {isLoggedIn && !theater && (
        <SideNav activePath={activePath} menuItems={menuItems} />
      )}

      {/* 顶栏：hideMobileHeader 时移动端隐藏（底部导航承担导航），md 及以上正常展示 */}
      <div className={hideMobileHeader ? 'hidden md:block' : ''}>
        <Header
          activePath={activePath}
          theater={theater}
          guest={!isLoggedIn}
          menuItems={menuItems}
        />
      </div>

      <main
        className={`flex-1 transition-all duration-300 ${
          hideMobileHeader
            ? 'pt-[env(safe-area-inset-top)] md:pt-[calc(4rem+env(safe-area-inset-top))]'
            : 'pt-[calc(4rem+env(safe-area-inset-top))]'
        } ${theater || !isLoggedIn ? '' : SIDEBAR_PADDING_CLASS} ${
          !isLoggedIn
            ? 'mb-0 pb-0'
            : theater
              ? 'mb-0 pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0'
              : 'mb-14 pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:mb-0'
        } ${theater ? 'md:h-screen md:overflow-hidden' : ''}`}
      >
        <div
          className={`transition-all duration-300 ${
            theater ? 'py-0 md:h-full' : 'pt-1 pb-4 lg:pt-1.5 lg:pb-6'
          } ${theater ? 'w-full px-0' : 'w-full px-2 lg:px-3'}`}
        >
          {children}
        </div>
      </main>

      {isLoggedIn && (
        <div className='md:hidden'>
          <MobileBottomNav activePath={activePath} menuItems={menuItems} />
        </div>
      )}
    </div>
  );
};

export default PageLayout;
