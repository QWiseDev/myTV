import { NextRequest, NextResponse } from 'next/server';

import { getAdminRoleFromRequest, requireAdmin } from '@/lib/admin-auth';
import { requireUser } from '@/lib/auth';
import { markRequestScoped } from '@/lib/request-scope';
import {
  createDefaultSlotUserData,
  getUserSlotData,
  saveUserSlotData,
  SlotStorageError,
  withSlotUserLock,
} from '@/lib/slot-storage';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

// 用户认证：复用统一的签名 cookie + 账号状态校验
async function authenticateUser(
  req: NextRequest,
): Promise<{ username: string | null; status?: number; error?: string }> {
  const auth = await requireUser(req);
  if (!auth.authInfo) {
    return { username: null, status: 401, error: '用户未登录' };
  }

  const guardResult = await ensureUserAccessOrResponse(
    auth.authInfo.username,
    auth.authInfo.timestamp,
  );
  if ('response' in guardResult) {
    return {
      username: null,
      status: guardResult.response.status,
      error: '账号不可用或会话已失效',
    };
  }

  return { username: auth.authInfo.username };
}

// 获取用户数据
export async function GET(req: NextRequest) {
  await markRequestScoped();
  try {
    // 用户认证
    const auth = await authenticateUser(req);
    if (auth.error || !auth.username) {
      return NextResponse.json(
        { error: auth.error || '认证失败' },
        { status: auth.status || 401 },
      );
    }

    // 获取用户数据；若封禁已过期，在用户锁内二次校验并落盘，避免与并发 spin/PATCH 互相覆盖
    let userData = await getUserSlotData(auth.username);
    if (userData.isBanned && Date.now() >= userData.banEndTime) {
      userData = await withSlotUserLock(auth.username, async () => {
        const latest = await getUserSlotData(auth.username!);
        if (latest.isBanned && Date.now() >= latest.banEndTime) {
          latest.isBanned = false;
          latest.banEndTime = 0;
          await saveUserSlotData(auth.username!, latest);
        }
        return latest;
      });
    }

    return NextResponse.json({
      success: true,
      user: userData,
    });
  } catch (error) {
    if (error instanceof SlotStorageError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error('获取老虎机用户数据异常:', error);
    return NextResponse.json({ error: '服务器错误' }, { status: 500 });
  }
}

// 重置用户数据（重新开始）
export async function DELETE(req: NextRequest) {
  try {
    // 用户认证
    const auth = await authenticateUser(req);
    if (auth.error || !auth.username) {
      return NextResponse.json(
        { error: auth.error || '认证失败' },
        { status: auth.status || 401 },
      );
    }

    const adminRole = await getAdminRoleFromRequest(req);
    const isAdmin = adminRole !== null;

    // 获取请求参数
    const { initialCoins = 1000 } = await req.json().catch(() => ({}));
    const maxInitialCoins = isAdmin ? 100000 : 1000;

    if (
      typeof initialCoins !== 'number' ||
      !Number.isFinite(initialCoins) ||
      initialCoins < 0 ||
      initialCoins > maxInitialCoins
    ) {
      return NextResponse.json(
        { error: `无效的初始金额，范围应为0-${maxInitialCoins}` },
        { status: 400 },
      );
    }

    const verifiedUsername = auth.username;
    return await withSlotUserLock(verifiedUsername, async () => {
      // 防止被封禁账号通过重置清空封禁状态
      const existingData = await getUserSlotData(verifiedUsername);
      if (
        !isAdmin &&
        existingData.isBanned &&
        Date.now() < existingData.banEndTime
      ) {
        return NextResponse.json(
          { error: '账号处于老虎机封禁期，无法重置' },
          { status: 403 },
        );
      }

      const normalizedCoins = Math.floor(initialCoins);
      const newUserData = createDefaultSlotUserData(normalizedCoins);

      // 保存新数据
      await saveUserSlotData(verifiedUsername, newUserData);

      return NextResponse.json({
        success: true,
        message: '账户已重置',
        user: newUserData,
      });
    });
  } catch (error) {
    if (error instanceof SlotStorageError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error('重置用户数据异常:', error);
    return NextResponse.json({ error: '服务器错误' }, { status: 500 });
  }
}

// 增加金币（严格限制为管理员功能）
export async function PATCH(req: NextRequest) {
  try {
    const admin = await requireAdmin(req);
    if ('response' in admin) return admin.response;

    // 获取请求参数
    const { coins, reason, username } = await req.json();

    if (typeof coins !== 'number' || !Number.isFinite(coins) || coins === 0) {
      return NextResponse.json({ error: '无效的金币数量' }, { status: 400 });
    }

    // 限制单次增减范围
    if (Math.abs(coins) > 10000) {
      return NextResponse.json(
        { error: '单次操作不能超过10000金币' },
        { status: 400 },
      );
    }

    const targetUsername =
      typeof username === 'string' && username.trim()
        ? username.trim()
        : admin.username;

    const updatedCoins = await withSlotUserLock(targetUsername, async () => {
      const userData = await getUserSlotData(targetUsername);
      userData.coins = Math.max(0, userData.coins + Math.floor(coins));
      await saveUserSlotData(targetUsername, userData);
      return userData.coins;
    });

    // 记录操作日志
    console.log(
      `管理员 ${admin.username} 为用户 ${targetUsername} ${coins > 0 ? '增加' : '减少'} ${Math.abs(coins)} 金币，原因: ${reason || '管理员操作'}`,
    );

    return NextResponse.json({
      success: true,
      message: `已${coins > 0 ? '增加' : '减少'} ${Math.abs(Math.floor(coins))} 金币`,
      coins: updatedCoins,
      changeAmount: Math.floor(coins),
    });
  } catch (error) {
    if (error instanceof SlotStorageError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error('修改用户金币异常:', error);
    return NextResponse.json({ error: '服务器错误' }, { status: 500 });
  }
}
