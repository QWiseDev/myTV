import type { UserPlayStat } from '@/lib/types';
import type { WatchingUpdate } from '@/lib/watching-updates';

import { calculateUserLevel, formatTime } from './playStatsShared';

export function StatsOverview({
  metrics,
}: {
  metrics: [string, string | number][];
}) {
  return (
    <dl className='mb-7 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4'>
      {metrics.map(([label, value], index) => (
        <div
          key={label}
          className={`min-w-0 rounded-xl border border-[#303632] p-4 sm:px-5 ${index === 0 ? 'col-span-2 bg-gradient-to-r from-[#1f3224] to-[#19251c]' : 'bg-[#191b1e]'}`}
        >
          <dt className='text-xs font-medium text-[#b4bdb7]'>{label}</dt>
          <dd
            className={`mt-2 break-words text-xl font-semibold tracking-tight tabular-nums sm:text-2xl ${index === 0 ? 'text-[#a4ef69]' : 'text-[#f2f4f3]'}`}
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function PersonalOverview({
  stats,
  updates,
}: {
  stats: UserPlayStat & { registrationDays: number };
  updates: WatchingUpdate | null;
}) {
  const loginCount = stats.loginCount ?? 0;
  return (
    <StatsOverview
      metrics={[
        ['累计播放进度', formatTime(stats.totalWatchTime)],
        ['播放记录', stats.totalPlays],
        ['观看影片（按来源去重）', stats.totalMovies ?? stats.totalPlays],
        ['每条平均进度', formatTime(stats.avgWatchTime)],
        ['常用来源', stats.mostWatchedSource || '暂无'],
        ['有新集数', updates?.updatedCount ?? '—'],
        ['待续看', updates?.continueWatchingCount ?? '—'],
        ['注册天数', stats.registrationDays ?? 0],
        ['距首次登录（天）', stats.loginDays ?? 0],
        ['登录次数', loginCount],
        ['观众等级', calculateUserLevel(loginCount).name],
      ]}
    />
  );
}
