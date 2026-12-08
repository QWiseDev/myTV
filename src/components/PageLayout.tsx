'use client';

import { usePathname, useSearchParams } from 'next/navigation';

import { SIDEBAR_PADDING_CLASS } from '@/lib/constants/layout';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';
import { useNavMenuItems } from '@/hooks/useNavMenus';
import { usePrefetchPlayRoute } from '@/hooks/usePrefetchPlayRoute';

import Header from './Header';
import MobileBottomNav from './MobileBottomNav';
import SideNav from './SideNav';

interface PageLayoutProps {
  children: React.ReactNode;
  initialLoggedIn: boolean;
  /** 服务端判定的黄果模块（成人源）访问权限，驱动导航菜单展示 */
  canAccessAdult?: boolean;
}

const PageLayout = ({
  children,
  initialLoggedIn,
  canAccessAdult = false,
}: PageLayoutProps) => {
  const pathname = usePathname();
  const params = useSearchParams();
  // 全站非播放页持续保活 /play 路由与 loading 边界预取，防止豆瓣/历史/片源库等入口点击卡顿
  usePrefetchPlayRoute(pathname !== '/play');
  const isLoggedIn = useIsLoggedIn(initialLoggedIn) && initialLoggedIn;
  const menuItems = useNavMenuItems(isLoggedIn, isLoggedIn && canAccessAdult);
  const isShortVideo = pathname === '/shortvideo';
  const theater = pathname === '/live' || pathname === '/play';
  const isPlayerPage = isShortVideo || theater;
  const showSideNav = isLoggedIn && !theater;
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
      {showSideNav && <SideNav activePath={activePath} menuItems={menuItems} />}

      {/* 短视频在移动端使用底部导航，桌面端和其他频道共用侧栏与顶栏。 */}
      <div className={isShortVideo ? 'hidden md:block' : ''}>
        <Header
          activePath={activePath}
          theater={theater}
          guest={!isLoggedIn}
          menuItems={menuItems}
        />
      </div>

      <main
        className={`flex-1 transition-all duration-300 ${
          isShortVideo
            ? 'pt-[env(safe-area-inset-top)] md:pt-[calc(4rem+env(safe-area-inset-top))]'
            : 'pt-[calc(4rem+env(safe-area-inset-top))]'
        } ${showSideNav ? SIDEBAR_PADDING_CLASS : ''} ${
          !isLoggedIn
            ? 'mb-0 pb-0'
            : isPlayerPage
              ? 'mb-0 pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0'
              : 'mb-14 pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:mb-0'
        } ${isPlayerPage ? 'md:h-screen md:overflow-hidden' : ''}`}
      >
        <div
          className={`w-full transition-all duration-300 ${
            isPlayerPage
              ? 'p-0 md:h-full'
              : 'px-2 pb-4 pt-1 lg:px-3 lg:pb-6 lg:pt-1.5'
          }`}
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
