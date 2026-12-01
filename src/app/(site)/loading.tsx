import { SKELETON_CONFIG } from '@/lib/constants/home';

import { CONTINUE_WATCHING_CARD_WIDTH_CLASS } from '@/components/ContinueWatching';
import SectionSkeleton from '@/components/SectionSkeleton';

export default function HomeLoading() {
  return (
    <div className='container mx-auto px-4 pb-4 pt-2 lg:px-6 lg:pb-6 lg:pt-3'>
      {/* 首屏轮播骨架 */}
      <div className='mb-6 h-[220px] w-full animate-pulse rounded-xl bg-[#e5e8ee] dark:bg-[#292c33] sm:h-[300px] lg:h-[360px]' />

      {/* 16:9 继续观看横版骨架 */}
      <section className='mb-8'>
        <div className='mb-4 flex items-center justify-between'>
          <div className='h-7 w-28 animate-pulse rounded bg-[#e5e8ee] dark:bg-[#292c33]' />
        </div>
        <div className='flex gap-4 overflow-hidden pb-3 sm:gap-5 md:gap-6'>
          {Array.from({
            length: SKELETON_CONFIG.CONTINUE_WATCHING_COUNT,
          }).map((_, index) => (
            <div key={index} className={CONTINUE_WATCHING_CARD_WIDTH_CLASS}>
              <div className='aspect-video w-full animate-pulse rounded-xl bg-[#e5e8ee] dark:bg-[#292c33]' />
            </div>
          ))}
        </div>
      </section>

      <SectionSkeleton />
      <SectionSkeleton />
    </div>
  );
}
