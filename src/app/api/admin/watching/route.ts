/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { db } from '@/lib/db';
import { hasFutureSaveTime } from '@/lib/play-stats-shared';
import { PlayRecord } from '@/lib/types';

export const runtime = 'nodejs';

// 展示窗口：最近 24 小时内的观看上报，按 save_time 倒序；
// 未来时间戳（旧客户端时钟错误的脏数据）不展示。
const WATCHING_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface WatchingEntry {
  username: string;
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
 * 实时观看面板数据（管理员）：遍历用户的播放记录（按人存储），
 * 取每人 save_time 最新的一条，展示最近 24 小时内的上报（倒序）。
 * IP 来自播放上报时写入的 user_ip:<username> 短 TTL 映射。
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

    const entries = await Promise.all(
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
    );

    const watching = entries
      .filter((entry): entry is WatchingEntry => entry !== null)
      .sort((a, b) => b.saveTime - a.saveTime);

    return NextResponse.json(
      { watching },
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
