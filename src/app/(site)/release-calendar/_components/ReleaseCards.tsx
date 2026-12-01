'use client';

import Link from 'next/link';
import { useState } from 'react';

import type { ReleaseCalendarItem } from '@/lib/types';
import { isUsableImageUrl, processImageUrl } from '@/lib/utils';

type ReleaseViewProps = { items: ReleaseCalendarItem[]; today: string };
const SYNOPSIS_PREVIEW_LENGTH = 68;

function releaseStatus(date: string, today: string) {
  if (date === today) return '今日上映';
  return date > today ? '即将上映' : '已上映';
}

export function ReleaseCard({
  item,
  today,
  view = 'grid',
}: {
  item: ReleaseCalendarItem;
  today: string;
  view?: 'grid' | 'timeline' | 'month';
}) {
  const compact = view !== 'grid';
  const [failedCover, setFailedCover] = useState<string>();
  const cover = isUsableImageUrl(item.cover) ? processImageUrl(item.cover) : '';
  const hasCover = Boolean(cover && cover !== failedCover);
  const [year, month, day] = item.releaseDate.split('-');
  const type = item.type === 'movie' ? '电影' : '电视剧';
  const metadata = [
    type,
    item.type === 'tv' && item.episodes ? `${item.episodes}集` : '',
    item.region,
    item.genre,
  ]
    .filter((value) => value && value !== '未知')
    .join(' · ');

  return (
    <article
      className={
        compact
          ? 'py-2'
          : 'h-full rounded-lg border border-[#e5e8ee] bg-white p-3 hover:border-[#00b84d]/50 dark:border-[#34363c] dark:bg-[#1c1d21] dark:hover:border-[#00b84d]/60'
      }
    >
      <Link
        href={`/search?q=${encodeURIComponent(item.title)}`}
        prefetch={false}
        aria-label={view === 'month' ? item.title : `站内搜索《${item.title}》`}
        className='group flex min-w-0 items-start gap-3 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00b84d] sm:gap-4'
      >
        {hasCover ? (
          <div
            className={`aspect-[2/3] shrink-0 overflow-hidden rounded-md bg-[#eef0f4] dark:bg-[#292c33] ${compact ? 'w-14' : 'w-20 sm:w-24'}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt=''
              src={cover}
              loading='lazy'
              referrerPolicy='no-referrer'
              onError={() => setFailedCover(cover)}
              className='h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:scale-[1.03]'
            />
          </div>
        ) : !compact ? (
          <time
            dateTime={item.releaseDate}
            aria-label={`${year}年${Number(month)}月${Number(day)}日`}
            className='flex aspect-[2/3] w-20 shrink-0 flex-col justify-center rounded-md bg-[#eef5f1] px-2.5 tabular-nums text-[#315c46] dark:bg-[#23332b] dark:text-[#b1d2be] sm:w-24 sm:px-3.5'
          >
            <span className='whitespace-nowrap border-b border-[#315c46]/20 pb-1.5 text-xs font-medium dark:border-[#b1d2be]/25'>
              {year}.{month}
            </span>
            <span className='mt-1.5 text-4xl font-semibold leading-none tracking-tight'>
              {day}
            </span>
          </time>
        ) : null}
        <div className='flex min-w-0 flex-1 flex-col self-stretch justify-center'>
          {!compact && (
            <p
              className={`mb-1.5 flex flex-wrap items-center gap-x-2 text-xs font-medium tabular-nums ${item.releaseDate === today ? 'text-[#08783b] dark:text-[#57e07a]' : 'text-[#5c626c] dark:text-[#9aa0ab]'}`}
            >
              {hasCover && (
                <time dateTime={item.releaseDate}>
                  {year}.{month}.{day}
                </time>
              )}
              <span>{releaseStatus(item.releaseDate, today)}</span>
            </p>
          )}
          <h3
            className='line-clamp-2 break-words text-[15px] font-semibold leading-snug text-[#111214] group-hover:text-[#08783b] dark:text-[#f5f7fc] dark:group-hover:text-[#57e07a]'
            title={item.title}
          >
            {item.title}
          </h3>
          <p
            className='mt-1 line-clamp-2 break-words text-xs leading-5 text-[#5c626c] dark:text-[#a8adb6]'
            title={metadata}
          >
            {metadata}
          </p>
          <div className='mt-1 space-y-0.5 text-xs leading-[1.125rem] text-[#5c626c] dark:text-[#9aa0ab]'>
            {item.director && item.director !== '未知' && (
              <p className='truncate' title={item.director}>
                <span className='mr-1.5'>导演</span>
                {item.director}
              </p>
            )}
            {item.actors && item.actors !== '未知' && (
              <p className='truncate' title={item.actors}>
                <span className='mr-1.5'>主演</span>
                {item.actors}
              </p>
            )}
          </div>
        </div>
      </Link>
      {item.description && (
        <div className='mt-2 text-xs leading-5 text-[#5c626c] dark:text-[#a8adb6]'>
          {item.description.length <= SYNOPSIS_PREVIEW_LENGTH ? (
            <p>{item.description}</p>
          ) : (
            <details className='group/intro'>
              <summary className='cursor-pointer rounded-sm focus-visible:outline-green-600'>
                <span className='group-open/intro:hidden'>
                  {item.description.slice(0, SYNOPSIS_PREVIEW_LENGTH)}…{' '}
                  <span className='text-green-700 dark:text-green-400'>
                    展开简介
                  </span>
                </span>
                <span className='hidden text-green-700 group-open/intro:inline dark:text-green-400'>
                  收起简介
                </span>
              </summary>
              <p className='mt-1 whitespace-pre-line'>{item.description}</p>
            </details>
          )}
        </div>
      )}
    </article>
  );
}

export function ReleaseGrid({ items, today }: ReleaseViewProps) {
  return (
    <ul className='grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3'>
      {items.map((item, index) => (
        <li key={`${item.id}-${index}`} className='min-w-0'>
          <ReleaseCard item={item} today={today} />
        </li>
      ))}
    </ul>
  );
}

export function ReleaseTimeline({ items, today }: ReleaseViewProps) {
  const groups = new Map<string, ReleaseCalendarItem[]>();
  for (const item of items) {
    const group = groups.get(item.releaseDate);
    if (group) group.push(item);
    else groups.set(item.releaseDate, [item]);
  }

  return (
    <div className='ml-1.5 border-l border-[#dce4de] dark:border-[#343c38]'>
      {Array.from(groups, ([date, releases]) => {
        const [year, month, day] = date.split('-');
        return (
          <section key={date} className='relative pb-6 pl-5 last:pb-0 sm:pl-7'>
            <span
              aria-hidden='true'
              className={`absolute -left-1.5 top-2 h-3 w-3 rounded-full border-2 border-[#00b84d] ${date === today ? 'bg-[#00b84d]' : 'bg-white dark:bg-[#141518]'}`}
            />
            <div className='mb-2 flex flex-wrap items-baseline gap-x-3'>
              <h2 className='text-base font-semibold tabular-nums text-[#111214] dark:text-[#f5f7fc] sm:text-lg'>
                <time dateTime={date}>
                  {year}年{Number(month)}月{Number(day)}日
                </time>
              </h2>
              <span
                className={`text-xs ${date === today ? 'font-semibold text-[#08783b] dark:text-[#57e07a]' : 'text-[#5c626c] dark:text-[#9aa0ab]'}`}
              >
                {releaseStatus(date, today)} · {releases.length} 部
              </span>
            </div>
            <ul className='grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3'>
              {releases.map((item, index) => (
                <li
                  key={`${item.id}-${index}`}
                  className='min-w-0 border-t border-[#e5e8ee] dark:border-[#34363c]'
                >
                  <ReleaseCard item={item} today={today} view='timeline' />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
