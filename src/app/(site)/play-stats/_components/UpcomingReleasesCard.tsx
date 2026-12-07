'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { statsDateKey } from '@/lib/date-utils';
import type { ReleaseCalendarItem } from '@/lib/types';

import { formatDate } from './playStatsShared';

const DAY_MS = 86_400_000;
const UPCOMING_DAYS = 14;

export default function UpcomingReleasesCard({
  revision,
}: {
  revision: number;
}) {
  const [items, setItems] = useState<ReleaseCalendarItem[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      setStatus('loading');
      try {
        const now = Date.now();
        const dateFrom = statsDateKey(now);
        const dateTo = statsDateKey(now + (UPCOMING_DAYS - 1) * DAY_MS);
        const response = await fetch(
          `/api/release-calendar?dateFrom=${dateFrom}&dateTo=${dateTo}`,
          { signal, cache: 'no-store' },
        );
        if (!response.ok) {
          if (
            !signal.aborted &&
            (response.status === 401 || response.status === 403)
          )
            setItems([]);
          throw new Error(`HTTP ${response.status}`);
        }
        const data = await response.json();
        if (!Array.isArray(data?.items)) throw new Error('上映日程格式有误');
        if (signal.aborted) return;
        setItems(data.items);
        setStatus('ready');
      } catch {
        if (!signal.aborted) setStatus('error');
      }
    };
    void load();
    return () => controller.abort();
  }, [revision]);

  return (
    <section className='mb-8 rounded-2xl border border-[#303632] bg-[#191d1b] p-4 text-white sm:p-6'>
      <div className='mb-4 flex items-center justify-between gap-3'>
        <div>
          <h3 className='text-lg font-bold'>即将上映</h3>
          {status === 'error' ? (
            <p role='alert' className='mt-1 text-sm text-[#c3cec6]'>
              上映日程加载失败，请刷新重试。
              {items.length > 0 && '下方为上次加载的日程。'}
            </p>
          ) : (
            <p className='mt-1 text-sm text-[#c3cec6]'>
              {status === 'loading'
                ? '正在获取最新内容...'
                : `未来两周有 ${items.length} 部作品定档`}
            </p>
          )}
        </div>
        <Link
          href='/release-calendar'
          prefetch={false}
          className='flex shrink-0 items-center gap-1 rounded-full px-3 py-2 text-sm text-[#90ef38] hover:bg-white/10'
        >
          查看全部 <ChevronRight aria-hidden className='h-4 w-4' />
        </Link>
      </div>
      {status === 'ready' && items.length === 0 && (
        <p className='py-6 text-center text-sm text-[#c3cec6]'>
          暂无即将上映的内容
        </p>
      )}
      <div className='flex flex-col gap-6'>
        {(['movie', 'tv'] as const).map((type) => {
          const group = items.filter((item) => item.type === type).slice(0, 7);
          if (!group.length) return null;
          return (
            <div key={type} className='min-w-0'>
              <h4 className='mb-3 border-b border-white/20 pb-2 text-sm font-medium text-[#c3cec6]'>
                {type === 'movie' ? '电影' : '电视剧'}
              </h4>
              <ul className='flex gap-3 overflow-x-auto pb-1'>
                {group.map((item, index) => (
                  <li
                    key={`${item.id}-${index}`}
                    className='min-w-[140px] shrink-0 rounded-lg border border-white/20 bg-white/10 p-3'
                  >
                    <div
                      title={item.title}
                      className='mb-1 line-clamp-2 text-sm font-medium'
                    >
                      {item.title}
                    </div>
                    <time
                      dateTime={item.releaseDate}
                      className='text-xs text-[#a0aaa4]'
                    >
                      {formatDate(item.releaseDate)}
                    </time>
                    <div className='truncate text-xs text-[#a0aaa4]'>
                      {item.region}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
