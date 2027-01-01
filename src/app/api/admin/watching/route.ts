import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { db } from '@/lib/db';
import {
  GUEST_WATCHING_HASH_KEY,
  isValidGuestWatchingRecord,
} from '@/lib/guest-watching';
import { hasFutureSaveTime } from '@/lib/play-stats-shared';
import { markRequestScoped } from '@/lib/request-scope';
import { PlayRecord } from '@/lib/types';

// 展示窗口：最近 24 小时内的观看上报，按 save_time 倒序；
// 未来时间戳（旧客户端时钟错误的脏数据）不展示。
const WATCHING_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface WatchingEntry {
  entryId: string;
  isGuest: boolean;
  username: string;
  visitorTag?: string;
  ip: string;
  title: string;
  sourceName: string;
  index: number;
  totalEpisodes: number;
  playTime: number;
  totalTime: number;
  remarks?: string;
  saveTime: number;
}

const USER_BATCH_SIZE = 8;

interface LatestWatchingIndexEntry {
  key: string;
  record: PlayRecord;
}

async function latestUserEntry(
  username: string,
  now: number,
  latestIndex: Record<string, unknown>,
  ipIndex: Record<string, unknown>,
): Promise<WatchingEntry | null> {
  const indexed = latestIndex[username] as LatestWatchingIndexEntry | undefined;
  let latest = indexed?.record ?? null;
  if (!latest) {
    const allRecords = await db.getAllPlayRecords(username);
    for (const record of Object.values(allRecords)) {
      const saveTime = record?.save_time;
      if (!record || typeof saveTime !== 'number') continue;
      if (!latest || saveTime > (latest.save_time ?? 0)) latest = record;
    }
  }
  if (!latest || typeof latest.save_time !== 'number') return null;
  if (hasFutureSaveTime(latest, now)) return null;
  if (now - latest.save_time > WATCHING_WINDOW_MS) return null;
  if (!latest) return null;

  const ip =
    (ipIndex[username] as string | undefined) ??
    ((await db.getCache(`user_ip:${username}`)) as string | null);

  return {
    entryId: `user:${username}`,
    isGuest: false,
    username,
    ip: ip || '—',
    title: latest.title,
    sourceName: latest.source_name,
    index: latest.index,
    totalEpisodes: latest.total_episodes,
    playTime: latest.play_time,
    totalTime: latest.total_time,
    remarks: latest.remarks || '',
    saveTime: latest.save_time || 0,
  };
}

async function loadWatching(configuredUsers: string[]) {
  const userSet = new Set(await db.getAllUsers());
  for (const username of configuredUsers) userSet.add(username);
  const now = Date.now();
  const [latestIndex, ipIndex] = await Promise.all([
    db.getCacheHash('watching:latest'),
    db.getCacheHash('watching:latest-ip'),
  ]);

  const usernames = Array.from(userSet);
  const userEntries: WatchingEntry[] = [];
  for (let i = 0; i < usernames.length; i += USER_BATCH_SIZE) {
    const batch = usernames.slice(i, i + USER_BATCH_SIZE);
    const entries = await Promise.allSettled(
      batch.map((username) =>
        latestUserEntry(username, now, latestIndex, ipIndex),
      ),
    );
    for (const entry of entries) {
      if (entry.status === 'rejected') throw entry.reason;
      if (entry.value) userEntries.push(entry.value);
    }
  }
  const guestHash = await db.getCacheHash(GUEST_WATCHING_HASH_KEY);
  const guestEntries: WatchingEntry[] = [];
  const staleGuestFields: string[] = [];

  for (const [field, value] of Object.entries(guestHash)) {
    if (!isValidGuestWatchingRecord(value)) {
      staleGuestFields.push(field);
      continue;
    }
    if (
      hasFutureSaveTime({ save_time: value.saveTime }, now) ||
      now - value.saveTime > WATCHING_WINDOW_MS
    ) {
      staleGuestFields.push(field);
      continue;
    }
    guestEntries.push({
      entryId: `guest:${field}`,
      isGuest: true,
      username: '访客',
      visitorTag: value.visitorId ? value.visitorId.slice(-4) : undefined,
      ip: value.ip || '—',
      title: value.title,
      sourceName: value.sourceName,
      index: value.index,
      totalEpisodes: value.totalEpisodes,
      playTime: value.playTime,
      totalTime: value.totalTime,
      remarks: value.remarks || '',
      saveTime: value.saveTime,
    });
  }

  if (staleGuestFields.length > 0) {
    void (typeof db.deleteCacheHashFields === 'function'
      ? db.deleteCacheHashFields(GUEST_WATCHING_HASH_KEY, staleGuestFields)
      : Promise.all(
          staleGuestFields.map((field) =>
            db.deleteCacheHashField(GUEST_WATCHING_HASH_KEY, field),
          ),
        ));
  }

  const watching = [...userEntries, ...guestEntries].sort(
    (a, b) => b.saveTime - a.saveTime,
  );

  return {
    watching,
    summary: {
      total: watching.length,
      users: userEntries.length,
      guests: guestEntries.length,
    },
  };
}

let pendingScan: ReturnType<typeof loadWatching> | undefined;

export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const admin = await requireAdmin(request);
    if ('response' in admin) return admin.response;
    // 仅合并本实例正在执行的扫描；每个请求独立鉴权并生成自己的响应。
    pendingScan ??= loadWatching(
      admin.config.UserConfig.Users.map((user) => user.username),
    ).finally(() => {
      pendingScan = undefined;
    });
    return NextResponse.json(await pendingScan, {
      headers: { 'Cache-Control': 'no-cache, no-store' },
    });
  } catch (err) {
    console.error('获取实时观看列表失败', err);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 },
    );
  }
}
