import { hasFutureSaveTime } from './play-stats-shared';
import { parseStorageKey } from './storage-key';
import type { LoginStats } from './storage-shared';
import type { ContentStat, PlayRecord, UserPlayStat } from './types';

export function buildUserPlayStatFromRecords(
  userName: string,
  playRecords: PlayRecord[],
  loginStats: LoginStats,
): UserPlayStat {
  // 剔除未来时间戳脏记录，避免其霸占最近播放与污染时长统计
  const records = playRecords.filter((record) => !hasFutureSaveTime(record));
  const totalWatchTime = records.reduce(
    (sum, record) => sum + (record.play_time || 0),
    0,
  );
  const totalPlays = records.length;
  const lastPlayTime = records.length
    ? Math.max(...records.map((r) => r.save_time || 0))
    : 0;

  const totalMovies = new Set(
    records.map((r) => `${r.title}_${r.source_name}_${r.year}`),
  ).size;

  const firstWatchDate = records.length
    ? Math.min(...records.map((r) => r.save_time || Date.now()))
    : Date.now();

  const recentRecords = [...records]
    .sort((a, b) => (b.save_time || 0) - (a.save_time || 0))
    .slice(0, 10);

  const avgWatchTime = totalPlays > 0 ? totalWatchTime / totalPlays : 0;

  const sourceMap = new Map<string, number>();
  records.forEach((record) => {
    const sourceName = record.source_name || '未知来源';
    sourceMap.set(sourceName, (sourceMap.get(sourceName) || 0) + 1);
  });

  const mostWatchedSource =
    sourceMap.size > 0
      ? Array.from(sourceMap.entries()).reduce((a, b) =>
          a[1] > b[1] ? a : b,
        )[0]
      : '';

  return {
    username: userName,
    totalWatchTime,
    totalPlays,
    lastPlayTime,
    recentRecords,
    avgWatchTime,
    mostWatchedSource,
    totalMovies,
    firstWatchDate,
    lastUpdateTime: Date.now(),
    loginCount: loginStats.loginCount,
    firstLoginTime: loginStats.firstLoginTime,
    lastLoginTime: loginStats.lastLoginTime,
    lastLoginDate: loginStats.lastLoginDate,
  };
}

export function aggregateContentStatsFromRecords(
  recordsByUsername: Array<[string, Record<string, PlayRecord>]>,
  limit: number,
): ContentStat[] {
  const contentMap = new Map<
    string,
    {
      record: PlayRecord;
      playCount: number;
      totalWatchTime: number;
      lastPlayed: number;
      users: Set<string>;
    }
  >();

  for (const [username, playRecords] of recordsByUsername) {
    for (const [key, record] of Object.entries(playRecords)) {
      let content = contentMap.get(key);
      if (!content) {
        content = {
          record,
          playCount: 0,
          totalWatchTime: 0,
          lastPlayed: 0,
          users: new Set(),
        };
        contentMap.set(key, content);
      }

      content.playCount += 1;
      content.totalWatchTime += record.play_time || 0;
      content.users.add(username);
      if ((record.save_time || 0) > content.lastPlayed) {
        content.lastPlayed = record.save_time || 0;
      }
    }
  }

  return Array.from(contentMap.entries())
    .map(([key, data]) => {
      const { source, id } = parseStorageKey(key) || { source: '', id: '' };
      return {
        source,
        id,
        title: data.record.title || '未知标题',
        source_name: data.record.source_name || '未知来源',
        cover: data.record.cover || '',
        year: data.record.year || '',
        playCount: data.playCount,
        totalWatchTime: data.totalWatchTime,
        averageWatchTime:
          data.playCount > 0 ? data.totalWatchTime / data.playCount : 0,
        lastPlayed: data.lastPlayed,
        uniqueUsers: data.users.size,
      };
    })
    .sort((a, b) => b.playCount - a.playCount)
    .slice(0, limit);
}
