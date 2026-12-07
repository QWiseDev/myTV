'use client';

import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { saveProgressBeforeNavigation } from '@/lib/play-navigation';
import type { NavMenuItem } from '@/hooks/useNavMenus';

/** 剧场模式导航直显项数上限：其余菜单收进「更多」下拉 */
const THEATER_NAV_VISIBLE_COUNT = 6;

interface HeaderTheaterNavProps {
  activePath: string;
  menuItems: NavMenuItem[];
  resetSignal: string;
}

/**
 * 剧场模式顶部横向导航（播放页 / 直播页）：
 * 前 N 项直显，剩余频道收进「更多」下拉，避免溢出顶栏。
 */
export function HeaderTheaterNav({
  activePath,
  menuItems,
  resetSignal,
}: HeaderTheaterNavProps) {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [prevResetSignal, setPrevResetSignal] = useState(resetSignal);
  if (prevResetSignal !== resetSignal) {
    setPrevResetSignal(resetSignal);
    setIsMoreOpen(false);
  }
  const moreRef = useRef<HTMLDivElement | null>(null);

  const visibleItems = menuItems.slice(0, THEATER_NAV_VISIBLE_COUNT);
  const moreItems = menuItems.slice(THEATER_NAV_VISIBLE_COUNT);

  useEffect(() => {
    if (!isMoreOpen) return undefined;
    const handlePointerDown = (e: MouseEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) {
        setIsMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [isMoreOpen]);

  return (
    <nav
      className='hidden min-w-0 flex-1 items-center justify-center gap-0.5 px-1 md:flex lg:gap-1'
      style={{
        msOverflowStyle: 'none',
        scrollbarWidth: 'none',
      }}
    >
      {visibleItems.map((item) => {
        const isActive = activePath === item.href;
        const Icon = item.icon;

        return (
          <Link
            key={item.label}
            href={item.href}
            prefetch={false}
            data-active={isActive}
            onNavigate={() => saveProgressBeforeNavigation(item.href)}
            className='group relative flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-xs font-medium transition-all duration-200 ease-out text-white/70 hover:bg-white/10 hover:text-white data-[active=true]:text-white data-[active=true]:font-semibold lg:px-2.5'
          >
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

      {moreItems.length > 0 && (
        <div ref={moreRef} className='relative shrink-0'>
          <button
            type='button'
            onClick={() => setIsMoreOpen((open) => !open)}
            className='flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-1.5 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white lg:px-2.5'
          >
            更多
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-200 ${
                isMoreOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
          {isMoreOpen && (
            <div className='absolute right-0 top-full z-[600] mt-1 w-44 overflow-hidden rounded-lg border border-white/10 bg-[#1c1d21]/[0.97] py-1 shadow-xl shadow-black/40 backdrop-blur-xl'>
              {moreItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    prefetch={false}
                    data-active={activePath === item.href}
                    onNavigate={() => {
                      setIsMoreOpen(false);
                      saveProgressBeforeNavigation(item.href);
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
  );
}
