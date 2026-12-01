import { aggregatePlayStats } from './play-stats-shared';
import type { PlayRecord } from './types';

const now = new Date('2026-12-01T12:00:00Z').getTime();
const day = 86_400_000;
const record = (daysAgo: number): PlayRecord => ({
  title: '影片',
  search_title: '影片',
  source_name: '片库',
  year: '2026',
  cover: '',
  index: 1,
  total_episodes: 1,
  play_time: 90,
  total_time: 120,
  save_time: now - daysAgo * day,
});

it('按最后播放计算滚动活跃人数，仅登录或注册的用户不计入', () => {
  const result = aggregatePlayStats(
    [
      {
        username: '仅登录',
        records: [],
        createdAt: now,
        loginStats: { lastLoginTime: now },
      },
      ...[0, 7, 30, 31].map((age) => ({
        username: `观众${age}`,
        records: [record(age)],
        loginStats: { lastLoginTime: now - 50 * day },
      })),
    ],
    now,
  );
  expect(result.activeUsers).toEqual({ daily: 1, weekly: 2, monthly: 3 });
  expect(result.totalUsers).toBe(5);
  expect(result.totalPlays).toBe(4);
  expect(result.totalWatchTime).toBe(360);
});
