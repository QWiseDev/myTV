import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { db } from '@/lib/db';
import { markRequestScoped } from '@/lib/request-scope';
import {
  normalizeSlotUserData,
  saveUserSlotData,
  SlotStorageError,
  withSlotUserLock,
} from '@/lib/slot-storage';

// 获取所有用户列表
export async function GET(req: NextRequest) {
  await markRequestScoped();
  try {
    const admin = await requireAdmin(req);
    if ('response' in admin) return admin.response;

    try {
      const userList = await db.listSlotUsers();
      return NextResponse.json({
        success: true,
        users: userList,
      });
    } catch (error) {
      console.error('Failed to get user data:', error);
    }

    return NextResponse.json({
      success: true,
      users: [],
    });
  } catch (error) {
    console.error('获取用户列表失败:', error);
    return NextResponse.json({ error: '服务器错误' }, { status: 500 });
  }
}

// 更新用户金币
export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin(req);
    if ('response' in admin) return admin.response;

    const { username, coins } = await req.json();

    if (
      !username ||
      typeof username !== 'string' ||
      typeof coins !== 'number' ||
      !Number.isFinite(coins)
    ) {
      return NextResponse.json({ error: '参数错误' }, { status: 400 });
    }

    return await withSlotUserLock(username, async () => {
      const rawUserData = await db.getSlotUserData(username);
      if (!rawUserData) {
        return NextResponse.json({ error: '用户不存在' }, { status: 404 });
      }
      const userData = normalizeSlotUserData(rawUserData);
      userData.coins = Math.min(1_000_000_000, Math.max(0, Math.floor(coins)));
      await saveUserSlotData(username, userData);

      return NextResponse.json({
        success: true,
        user: {
          username,
          ...userData,
        },
      });
    });
  } catch (error) {
    if (error instanceof SlotStorageError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error('更新用户金币失败:', error);
    return NextResponse.json({ error: '服务器错误' }, { status: 500 });
  }
}
