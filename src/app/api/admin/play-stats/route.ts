import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { db } from '@/lib/db';
import {
  aggregatePlayStats,
  PlayStatsUserInput,
} from '@/lib/play-stats-shared';

// 导出类型供页面组件使用
export type { PlayStatsResult } from '@/lib/types';

export const runtime = 'nodejs';

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request);
  if ('response' in admin) return admin.response;

  try {
    const config = admin.config;
    const allUsers = config.UserConfig.Users;
    const PROJECT_START_DATE = new Date('2025-09-14').getTime();

    // 分批并行收集每个用户的统计数据与全量播放记录（组合读取，每用户 1 次 RTT）
    const USER_DATA_BATCH_SIZE = 8;
    const userDatas: PlayStatsUserInput[] = [];

    for (let i = 0; i < allUsers.length; i += USER_DATA_BATCH_SIZE) {
      const batch = allUsers.slice(i, i + USER_DATA_BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map(async (user) => {
          const { stat, records } = await db.getUserPlayStatWithRecords(
            user.username,
          );
          return {
            username: user.username,
            createdAt: user.createdAt || PROJECT_START_DATE,
            records,
            loginStats: stat,
          };
        }),
      );
      userDatas.push(...batchResults);
    }

    const result = aggregatePlayStats(userDatas);

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'no-store', // 不缓存，确保数据实时性
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: '获取播放统计失败',
        details: (error as Error).message,
      },
      { status: 500 },
    );
  }
}
