'use client';

import { LayoutGrid } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useState } from 'react';

import { isPlayPagePath, saveProgressAndNavigate } from '@/lib/play-navigation';
import { isNavActive, useNavMenuItems } from '@/hooks/useNavMenus';

interface MobileBottomNavProps {
  /**
   * 主动指定当前激活的路径。当未提供时，自动使用 usePathname() 获取的路径。
   */
  activePath?: string;
}

// 底部导航常驻入口数量，其余频道（动漫/综艺/直播/黄果等）收进「更多」弹层
const PRIMARY_NAV_COUNT = 5;

const MobileBottomNav = ({ activePath }: MobileBottomNavProps) => {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);

  // 当前激活路径：优先使用传入的 activePath，否则回退到浏览器地址
  const currentActive = activePath ?? pathname;

  // 全站共享菜单：底部导航仅保留首页 + 内容频道
  const navItems = useNavMenuItems().filter(
    (item) => item.label === '首页' || item.group === 'channel',
  );
  const primaryItems = navItems.slice(0, PRIMARY_NAV_COUNT);
  const moreItems = navItems.slice(PRIMARY_NAV_COUNT);
  // 「更多」里任一频道激活时，更多按钮本身也高亮
  const moreActive = moreItems.some((item) =>
    isNavActive(currentActive, item.href),
  );

  // 处理导航点击，特别是在播放页面时的特殊处理
  const handleNavClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
      if (isPlayPagePath()) {
        e.preventDefault();
        e.stopPropagation();
        saveProgressAndNavigate(href);
      }
    },
    [],
  );

  const renderNavLink = (item: (typeof navItems)[number]) => {
    const active = isNavActive(currentActive, item.href);
    return (
      <Link
        href={item.href}
        onClick={(e) => handleNavClick(e, item.href)}
        className='group relative flex flex-col items-center justify-center w-full h-14 gap-1 text-xs'
      >
        {/* 图标容器：激活态暖色圆角底 + 微浮起，呼应首页板块图标风格 */}
        <div
          className={`relative flex items-center justify-center h-7 w-7 rounded-lg transition-all duration-200 ${
            active
              ? 'bg-[#e6f9ef] dark:bg-[#009940]/15 scale-105'
              : 'group-hover:bg-[#eef0f4] dark:group-hover:bg-[#292c33]/60 group-hover:scale-105'
          }`}
        >
          <item.icon
            className={`h-5 w-5 transition-colors duration-200 ${
              active
                ? 'text-[#009940] dark:text-[#57e07a]'
                : 'text-[#5c626c] dark:text-[#9aa0ab] group-hover:text-[#009940] dark:group-hover:text-[#57e07a]'
            }`}
          />
        </div>
        <span
          className={
            active
              ? 'text-[#009940] dark:text-[#57e07a] font-medium'
              : 'text-[#5c626c] dark:text-[#d5d9e0]'
          }
        >
          {item.label}
        </span>
      </Link>
    );
  };

  return (
    <>
      {/* 「更多」频道弹层：收纳低频内容频道 */}
      {moreOpen && moreItems.length > 0 && (
        <>
          <div
            className='fixed inset-0 z-[600] md:hidden'
            onClick={() => setMoreOpen(false)}
          />
          <div className='fixed left-2 right-2 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-[601] rounded-2xl border border-[#e5e8ee] bg-[#ffffff]/95 p-3 shadow-xl backdrop-blur-xl dark:border-[#3a3d44] dark:bg-[#1c1e24]/95 md:hidden'>
            <div
              className='grid gap-1'
              style={{
                gridTemplateColumns: `repeat(${moreItems.length > 4 ? 5 : 4}, minmax(0, 1fr))`,
              }}
            >
              {moreItems.map((item) => {
                const active = isNavActive(currentActive, item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={(e) => {
                      handleNavClick(e, item.href);
                      setMoreOpen(false);
                    }}
                    className='group flex flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-xs transition-colors hover:bg-[#eef0f4] dark:hover:bg-[#292c33]/60'
                  >
                    <item.icon
                      className={`h-5 w-5 transition-colors duration-200 ${
                        active
                          ? 'text-[#009940] dark:text-[#57e07a]'
                          : 'text-[#5c626c] dark:text-[#9aa0ab] group-hover:text-[#009940] dark:group-hover:text-[#57e07a]'
                      }`}
                    />
                    <span
                      className={
                        active
                          ? 'text-[#009940] dark:text-[#57e07a] font-medium'
                          : 'text-[#5c626c] dark:text-[#d5d9e0]'
                      }
                    >
                      {item.label}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
        </>
      )}

      <nav
        className='fixed bottom-0 left-0 right-0 z-[600] border-t border-[#e5e8ee] bg-[#ffffff]/92 backdrop-blur-xl dark:border-[#3a3d44] dark:bg-[#111214]/92 md:hidden'
        style={{
          /* 紧贴视口底部，同时在内部留出安全区高度 */
          bottom: 0,
          paddingBottom: 'env(safe-area-inset-bottom)',
          minHeight: 'calc(3.5rem + env(safe-area-inset-bottom))',
        }}
      >
        <ul className='flex items-center overflow-x-auto scrollbar-hide'>
          {primaryItems.map((item) => (
            <li
              key={item.href}
              className='flex-shrink-0'
              style={{
                width: `${100 / (PRIMARY_NAV_COUNT + 1)}vw`,
                minWidth: `${100 / (PRIMARY_NAV_COUNT + 1)}vw`,
              }}
            >
              {renderNavLink(item)}
            </li>
          ))}
          {moreItems.length > 0 && (
            <li
              className='flex-shrink-0'
              style={{
                width: `${100 / (PRIMARY_NAV_COUNT + 1)}vw`,
                minWidth: `${100 / (PRIMARY_NAV_COUNT + 1)}vw`,
              }}
            >
              <button
                onClick={() => setMoreOpen((prev) => !prev)}
                className='group relative flex flex-col items-center justify-center w-full h-14 gap-1 text-xs'
              >
                <div
                  className={`relative flex items-center justify-center h-7 w-7 rounded-lg transition-all duration-200 ${
                    moreOpen || moreActive
                      ? 'bg-[#e6f9ef] dark:bg-[#009940]/15 scale-105'
                      : 'group-hover:bg-[#eef0f4] dark:group-hover:bg-[#292c33]/60 group-hover:scale-105'
                  }`}
                >
                  <LayoutGrid
                    className={`h-5 w-5 transition-colors duration-200 ${
                      moreOpen || moreActive
                        ? 'text-[#009940] dark:text-[#57e07a]'
                        : 'text-[#5c626c] dark:text-[#9aa0ab] group-hover:text-[#009940] dark:group-hover:text-[#57e07a]'
                    }`}
                  />
                </div>
                <span
                  className={
                    moreOpen || moreActive
                      ? 'text-[#009940] dark:text-[#57e07a] font-medium'
                      : 'text-[#5c626c] dark:text-[#d5d9e0]'
                  }
                >
                  更多
                </span>
              </button>
            </li>
          )}
        </ul>
      </nav>
    </>
  );
};

export default MobileBottomNav;
