'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { saveProgressAndNavigate } from '@/lib/play-navigation';

import { useSite } from './SiteProvider';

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
      title={siteName}
      className='group flex h-16 min-w-0 select-none items-center gap-1.5'
      onClick={handleLogoClick}
    >
      <Image
        src='/icons/icon-192x192.png'
        unoptimized
        width={compact ? 30 : 32}
        height={compact ? 30 : 32}
        alt=''
        className='shrink-0 rounded-[24%] transition-transform group-hover:scale-105'
      />
      <span
        className={`max-w-[7em] truncate font-extrabold tracking-tight text-[#183321] dark:text-[#f1f5ef] ${
          compact ? 'text-[15px]' : 'text-[17px]'
        }`}
      >
        {siteName}
      </span>
    </Link>
  );
};

export default Logo;
