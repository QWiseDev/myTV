'use client';

import { ChevronLeft, ChevronRight, Film, Search, Tv } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { toDateKey } from '@/lib/date-utils';
import type { ReleaseCalendarItem } from '@/lib/types';

const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
const navButton =
  'inline-flex h-10 min-w-10 items-center justify-center rounded-lg text-sm font-medium hover:bg-gray-100 focus-visible:outline-green-600 dark:hover:bg-gray-700';

export default function ReleaseMonth({
  items,
  today,
}: {
  items: ReleaseCalendarItem[];
  today: string;
}) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const activeDate = selectedDate ?? items[0]?.releaseDate ?? today;
  const [year, month, selectedDay] = activeDate.split('-').map(Number);
  const monthKey = activeDate.slice(0, 7);
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const releasesByDay = useMemo(() => {
    const grouped = new Map<string, ReleaseCalendarItem[]>();
    for (const item of items) {
      if (!item.releaseDate.startsWith(monthKey)) continue;
      const dayItems = grouped.get(item.releaseDate);
      if (dayItems) dayItems.push(item);
      else grouped.set(item.releaseDate, [item]);
    }
    return grouped;
  }, [items, monthKey]);
  const selectedItems = releasesByDay.get(activeDate) ?? [];

  function changeMonth(offset: number) {
    const firstDate = toDateKey(Date.UTC(year, month - 1 + offset, 1));
    const nextMonth = firstDate.slice(0, 7);
    if (today.startsWith(nextMonth)) {
      setSelectedDate(today);
      return;
    }
    const firstRelease = items.find((item) =>
      item.releaseDate.startsWith(nextMonth),
    );
    setSelectedDate(firstRelease?.releaseDate ?? firstDate);
  }

  return (
    <div className='grid min-w-0 gap-5 text-gray-950 dark:text-gray-50 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]'>
      <section
        aria-label='月历'
        className='min-w-0 rounded-xl border border-gray-200 bg-white p-2 dark:border-[#303030] dark:bg-gray-900 sm:p-5'
      >
        <header className='mb-3 flex flex-wrap items-center justify-between gap-1 px-1 sm:mb-5'>
          <h2 className='text-lg font-bold tabular-nums sm:text-xl'>
            {year}年{month}月
          </h2>
          <div className='flex items-center'>
            <button
              type='button'
              aria-label='上个月'
              onClick={() => changeMonth(-1)}
              className={navButton}
            >
              <ChevronLeft className='h-4 w-4' aria-hidden />
            </button>
            <button
              type='button'
              aria-label='回到今天'
              onClick={() => setSelectedDate(today)}
              className={`${navButton} px-2 text-green-700 dark:text-green-300`}
            >
              今天
            </button>
            <button
              type='button'
              aria-label='下个月'
              onClick={() => changeMonth(1)}
              className={navButton}
            >
              <ChevronRight className='h-4 w-4' aria-hidden />
            </button>
          </div>
        </header>

        <div className='grid grid-cols-7 text-center' aria-hidden>
          {weekdays.map((day) => (
            <span
              key={day}
              className='pb-2 text-xs text-gray-500 dark:text-gray-400'
            >
              周{day}
            </span>
          ))}
        </div>
        <div className='grid grid-cols-7 gap-px'>
          {Array.from({ length: daysInMonth }, (_, index) => {
            const day = index + 1;
            const date = `${monthKey}-${String(day).padStart(2, '0')}`;
            const releases = releasesByDay.get(date) ?? [];
            const isToday = date === today;
            return (
              <button
                type='button'
                key={date}
                style={
                  day === 1 ? { gridColumnStart: firstWeekday + 1 } : undefined
                }
                aria-label={`${year}年${month}月${day}日${isToday ? '，今天' : ''}，${releases.length} 部上映`}
                aria-current={isToday ? 'date' : undefined}
                aria-pressed={date === activeDate}
                onClick={() => setSelectedDate(date)}
                className={`flex min-h-14 min-w-0 flex-col items-center border-t px-0.5 py-1.5 focus-visible:z-10 focus-visible:outline-green-600 sm:min-h-[80px] sm:items-start sm:px-2 ${date === activeDate ? 'rounded-lg border-transparent bg-green-50 ring-1 ring-inset ring-green-500 dark:bg-green-900' : 'border-gray-200 hover:bg-gray-50 dark:border-[#303030] dark:hover:bg-gray-800'}`}
              >
                <span
                  className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full text-sm font-semibold tabular-nums ${isToday ? 'bg-green-700 text-white dark:bg-green-400 dark:text-gray-950' : ''}`}
                >
                  {day}
                </span>
                {releases.length > 0 && (
                  <>
                    <span className='max-w-full truncate text-[11px] font-medium text-green-700 dark:text-green-300'>
                      {releases.length} 部
                    </span>
                    <span className='hidden w-full truncate text-left text-xs text-gray-600 dark:text-gray-400 sm:block'>
                      {releases[0].title}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section
        aria-label='当日片单'
        className='min-w-0 self-start rounded-xl border border-gray-200 bg-white px-4 py-5 dark:border-[#303030] dark:bg-gray-900 sm:px-5'
      >
        <div
          aria-live='polite'
          className='flex flex-wrap items-baseline justify-between gap-2'
        >
          <h3 className='text-lg font-bold'>
            {month}月{selectedDay}日
            {activeDate === today && (
              <span className='ml-2 text-sm font-medium text-green-700 dark:text-green-300'>
                今天
              </span>
            )}
          </h3>
          <span className='text-xs text-gray-500 dark:text-gray-400'>
            {selectedItems.length} 部上映
          </span>
        </div>
        {selectedItems.length > 0 ? (
          <ul className='mt-3 divide-y divide-gray-200 dark:divide-[#303030]'>
            {selectedItems.map((item, index) => {
              const Icon = item.type === 'movie' ? Film : Tv;
              return (
                <li key={`${item.id}-${index}`}>
                  <Link
                    href={`/search?q=${encodeURIComponent(item.title)}`}
                    prefetch={false}
                    aria-label={item.title}
                    title={`在站内搜索《${item.title}》`}
                    className='group flex min-w-0 items-center gap-3 rounded-md py-3 focus-visible:outline-green-600'
                  >
                    <Icon
                      className='h-5 w-5 shrink-0 text-gray-500 dark:text-gray-400'
                      aria-hidden
                    />
                    <div className='min-w-0 flex-1'>
                      <p className='break-words text-sm font-semibold group-hover:text-green-700 dark:group-hover:text-green-300'>
                        {item.title}
                      </p>
                      <p className='mt-1 truncate text-xs text-gray-500 dark:text-gray-400'>
                        {[
                          item.type === 'movie' ? '电影' : '电视剧',
                          item.region,
                          item.genre,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <Search
                      className='h-4 w-4 shrink-0 text-gray-400 group-hover:text-green-600'
                      aria-hidden
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className='mt-4 border-t border-gray-200 pt-4 text-sm text-gray-500 dark:border-[#303030] dark:text-gray-400'>
            {releasesByDay.size ? '当天暂无上映安排' : '本月暂无上映安排'}
          </p>
        )}
      </section>
    </div>
  );
}
