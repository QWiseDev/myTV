import { Popcorn } from 'lucide-react';
import type { ComponentPropsWithoutRef } from 'react';

export default function AIRecommendButton({
  children,
  className = 'h-9 px-3 text-sm',
  ...props
}: ComponentPropsWithoutRef<'button'>) {
  return (
    <button
      type='button'
      title='爆米花 · 你的追剧搭子'
      aria-label='爆米花 · 追剧搭子'
      {...props}
      className={`group relative inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-[#415044] bg-[#1b2820] font-semibold text-[#edf4e9] transition-colors hover:border-[#7d9e63] hover:bg-[#293b2b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#90ef38] ${className}`}
    >
      <Popcorn aria-hidden='true' className='h-4 w-4 shrink-0 text-[#a4ef69]' />
      {children}
    </button>
  );
}
