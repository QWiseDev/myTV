'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { saveProgressAndNavigate } from '@/lib/play-navigation';

import { useSite } from './SiteProvider';

/**
 * 站点 Logo：爱奇艺式绿色圆角方块图标 + 站点名，播放页点击时先保存进度再跳回首页。
 * compact 模式只显示图标（爱奇艺侧栏为纯图标置顶），用于窄侧栏避免站名换行。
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
      className='flex items-center h-16 select-none group'
      onClick={handleLogoClick}
    >
      <div className='relative flex items-center gap-2.5'>
        {/* 访客可见的本站静态图：/_next/image 对未登录返回 401（防开放代理），必须 unoptimized 直出 */}
        <Image
          src='/icons/logo-mark-sm.png'
          alt={siteName}
          width={36}
          height={36}
          unoptimized
          className='h-9 w-9 rounded-[10px] shadow-sm transition-transform duration-200 group-hover:scale-105'
          draggable={false}
        />
        {!compact && (
          <span className='relative text-2xl font-semibold tracking-normal whitespace-nowrap text-[#111214] transition-colors duration-200 group-hover:text-[#00b84d] dark:text-[#f5f7fc] dark:group-hover:text-[#00d157]'>
            {siteName}
          </span>
        )}
      </div>
    </Link>
  );
};

export default Logo;
