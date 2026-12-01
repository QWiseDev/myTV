import { CalendarDays, ChevronRight } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

import type { ReleaseCalendarItem } from '@/lib/types';

import cinemaNight from '@/app/login/cinema-night.webp';

const fullDate = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'long',
  timeZone: 'UTC',
});

export default function ReleaseHeader({
  today,
  nextRelease,
}: {
  today: string;
  nextRelease?: ReleaseCalendarItem;
}) {
  return (
    <header className='relative isolate flex min-h-40 items-center overflow-hidden rounded-2xl bg-[#13241b] px-5 py-6 text-white sm:min-h-48 sm:px-8'>
      <div
        aria-hidden
        className='pointer-events-none absolute inset-0 -z-10 sm:left-1/4'
      >
        <Image
          src={cinemaNight}
          fill
          alt=''
          priority
          unoptimized
          className='object-cover object-[50%_54%]'
        />
        <div className='absolute inset-0 bg-gradient-to-r from-[#13241b] via-[#13241b]/75 to-transparent sm:via-[#13241b]/20' />
      </div>
      <div className='min-w-0 max-w-[72%] sm:max-w-[58%]'>
        <p className='flex items-center gap-2 text-xs font-medium tracking-wide text-[#a9e9c1]'>
          <CalendarDays aria-hidden className='h-4 w-4 shrink-0' />
          <time dateTime={today}>{fullDate.format(new Date(today))}</time>
        </p>
        <h1 className='my-2 text-2xl font-bold tracking-tight sm:my-3 sm:text-4xl'>
          影视上映日程
        </h1>
        {nextRelease ? (
          <Link
            href={`/search?q=${encodeURIComponent(nextRelease.title)}`}
            prefetch={false}
            className='inline-flex max-w-full items-center gap-1 rounded text-sm text-white/85 hover:text-green-200 focus-visible:outline-green-300'
          >
            <span className='shrink-0 text-white/65'>
              {nextRelease.releaseDate === today ? '今日上映' : '即将上映'}
            </span>
            <time
              className='ml-1 shrink-0 tabular-nums'
              dateTime={nextRelease.releaseDate}
            >
              {nextRelease.releaseDate.slice(5).replace('-', '.')}
            </time>
            <span className='truncate'>{nextRelease.title}</span>
            <ChevronRight aria-hidden className='h-3.5 w-3.5 shrink-0' />
          </Link>
        ) : (
          <p className='text-sm text-white/65'>排期来源 · 漫漫看</p>
        )}
      </div>
    </header>
  );
}
