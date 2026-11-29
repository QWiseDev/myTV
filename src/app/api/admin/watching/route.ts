/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { db } from '@/lib/db';
import {
  GUEST_WATCHING_HASH_KEY,
  isValidGuestWatchingRecord,
} from '@/lib/guest-watching';
import { hasFutureSaveTime } from '@/lib/play-stats-shared';
import { PlayRecord } from '@/lib/types';

export const runtime = 'nodejs';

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

// 强制动态渲染，避免在构建时预生成
/**
 * 实时观看面板数据（管理员）：
 * - 登录用户：遍历播放记录取每人 save_time 最新一条，IP 来自 user_ip:<username>；
 * - 访客用户：读取 cache:guest_watching Hash 中的匿名心跳并惰性回收过期条目；
 * 统一展示最近 24 小时内的上报（倒序）。
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if ('response' in admin) return admin.response;

    // 遍历范围 = 用户索引 SET ∪ 管理配置里的用户列表：
    // 两者可能不同步（如 owner 账号不在索引 SET 中），并集避免漏掉观看中的用户
    const userSet = new Set(await db.getAllUsers());
    admin.config?.UserConfig?.Users?.forEach((user) => {
      if (user?.username) userSet.add(user.username);
    });
    const now = Date.now();

    const [userEntries, guestHash] = await Promise.all([
      Promise.all(
        Array.from(userSet).map(
          async (username): Promise<WatchingEntry | null> => {
            try {
              const allRecords = await db.getAllPlayRecords(username);
              let latest: PlayRecord | null = null;
              for (const record of Object.values(allRecords)) {
                const saveTime = record?.save_time;
                if (!record || typeof saveTime !== 'number') continue;
                if (hasFutureSaveTime(record, now)) continue;
                if (now - saveTime > WATCHING_WINDOW_MS) continue;
                if (!latest || saveTime > (latest.save_time ?? 0)) {
                  latest = record;
                }
              }
              if (!latest) return null;

              const ip = (await db.getCache(`user_ip:${username}`)) as
                | string
                | null;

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
            } catch (error) {
              console.warn(`读取播放记录失败 (${username}):`, error);
              return null;
            }
          },
        ),
      ),
      db.getCacheHash(GUEST_WATCHING_HASH_KEY).catch((error) => {
        console.warn('读取访客实时观看缓存失败:', error);
        return {} as Record<string, unknown>;
      }),
    ]);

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
      void Promise.allSettled(
        staleGuestFields.map((field) =>
          db.deleteCacheHashField(GUEST_WATCHING_HASH_KEY, field),
        ),
      );
    }

    const validUserEntries = userEntries.filter(
      (entry): entry is WatchingEntry => entry !== null,
    );
    const watching = [...validUserEntries, ...guestEntries].sort(
      (a, b) => b.saveTime - a.saveTime,
    );

    return NextResponse.json(
      {
        watching,
        summary: {
          total: watching.length,
          users: validUserEntries.length,
          guests: guestEntries.length,
        },
      },
      { headers: { 'Cache-Control': 'no-cache, no-store' } },
    );
  } catch (err) {
    console.error('获取实时观看列表失败', err);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 },
    );
  }
}
