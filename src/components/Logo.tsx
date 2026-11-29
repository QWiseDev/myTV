'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { saveProgressAndNavigate } from '@/lib/play-navigation';

import { useSite } from './SiteProvider';

/**
 * 站点 Logo：爱奇艺式深色胶囊字标（绿色加粗 KLM 卡拉米），播放页点击时先保存进度再跳回首页。
 * compact 模式只显示 KLM 拉丁部分（窄侧栏避免整粒胶囊溢出换行）。
 */
const Logo = ({ compact = false }: { compact?: boolean }) => {
  const { siteName } = useSite();
  const pathname = usePathname();

  const handleLogoClick = (e: React.MouseEvent) => {
    // 在播放页面需要特殊处理
    if (pathname?.includes('/play')) {
      e.preventDefault();
      e.stopPropagation();
      saveProgressAndNavigate('/');
    }
  };

  return (
    <Link
      href='/'
      aria-label={siteName}
      className='flex h-16 select-none items-center group'
      onClick={handleLogoClick}
    >
      <div className='flex h-9 items-center rounded-full border border-[#33363c]/60 bg-[#1e2024] px-3.5 shadow-sm transition-all duration-200 group-hover:border-[#0dc35a]/50 dark:border-[#3f444c] dark:bg-[#232529]'>
        <span className='whitespace-nowrap text-[17px] font-extrabold leading-none tracking-tight text-[#0dc35a] transition-all duration-200 group-hover:brightness-110'>
          KLM
        </span>
        {!compact && (
          <span className='ml-3 whitespace-nowrap text-[17px] font-extrabold leading-none text-[#0dc35a] transition-all duration-200 group-hover:brightness-110'>
            卡拉米
          </span>
        )}
      </div>
    </Link>
  );
};

export default Logo;
