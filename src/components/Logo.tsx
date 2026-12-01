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
      className='flex h-16 select-none items-center group'
      onClick={handleLogoClick}
    >
      <Image
        src='/icons/icon-192x192.png'
        unoptimized
        width={compact ? 38 : 32}
        height={compact ? 38 : 32}
        alt=''
        className='shrink-0 rounded-[24%] transition-transform group-hover:scale-105'
      />
      {!compact && (
        <span className='ml-2 max-w-[7em] truncate text-[17px] font-extrabold tracking-tight text-[#07863c] dark:text-[#8dfa32]'>
          {siteName}
        </span>
      )}
    </Link>
  );
};

export default Logo;
