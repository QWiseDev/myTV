'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { saveProgressAndNavigate } from '@/lib/play-navigation';

import { useSite } from './SiteProvider';

/**
 * 站点 Logo：裸绿字标（无底壳胶囊，绿色加粗 KLM 影视），播放页点击时先保存进度再跳回首页。
 * compact 模式（窄侧栏）用 15px 字号避免溢出换行。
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
      <div className='flex h-9 items-center px-1'>
        <span className='whitespace-nowrap text-[16px] font-extrabold leading-none tracking-tight text-[#0dc35a] transition-all duration-200 group-hover:brightness-110'>
          KLM
        </span>
        <span
          className={`ml-1.5 whitespace-nowrap text-[15px] font-extrabold leading-none text-[#0dc35a] transition-all duration-200 group-hover:brightness-110 ${
            compact ? 'text-[14px]' : ''
          }`}
        >
          影视
        </span>
      </div>
    </Link>
  );
};

export default Logo;
