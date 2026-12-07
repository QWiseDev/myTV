import { NextRequest, NextResponse } from 'next/server';

import { requireUser } from '@/lib/auth';
import { calculateRegistrationDays } from '@/lib/date-utils';
import { db } from '@/lib/db';
import { markRequestScoped } from '@/lib/request-scope';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    // 从 cookie 获取用户信息
    const auth = await requireUser(request);
    if (!auth.authInfo) return auth.response;
    const authInfo = auth.authInfo;

    const guardResult = await ensureUserAccessOrResponse(
      authInfo.username,
      authInfo.timestamp,
    );
    if ('response' in guardResult) {
      return guardResult.response;
    }
    const { user: resolvedUser } = guardResult.resolved;

    // 获取用户个人统计数据
    const userStats = await db.getUserPlayStat(authInfo.username);

    // 获取用户配置信息来获取真实的创建时间
    // 设置项目开始时间，2025年9月14日（与管理员统计保持一致）
    const PROJECT_START_DATE = new Date('2025-09-14').getTime();
    let userCreatedAt = PROJECT_START_DATE;

    // 对于所有用户（包括站长），都尝试从配置中获取创建时间
    // 使用与管理员统计相同的逻辑
    userCreatedAt = resolvedUser?.createdAt || PROJECT_START_DATE;

    // 增强统计数据：添加注册天数和登录天数计算
    const registrationDays = calculateRegistrationDays(userCreatedAt);
    // 登入天数从登入时间计算，而不是观看时间
    const firstLoginTime =
      userStats.firstLoginTime ||
      userStats.lastLoginTime ||
      userStats.lastLoginDate ||
      0;
    const loginDays =
      firstLoginTime > 0 ? calculateRegistrationDays(firstLoginTime) : 0;

    const enhancedStats = {
      ...userStats,
      // 确保新字段有默认值
      totalMovies: userStats.totalMovies ?? userStats.totalPlays ?? 0,
      firstWatchDate:
        userStats.firstWatchDate ?? userStats.lastPlayTime ?? Date.now(),
      lastUpdateTime: userStats.lastUpdateTime ?? Date.now(),
      // 注册天数计算（基于真实的用户创建时间）
      registrationDays,
      // 登录天数计算（基于登入时间）
      loginDays,
      // 确保包含登入次数
      loginCount: userStats.loginCount ?? 0,
      // 确保包含登入时间（兼容已有字段）
      firstLoginTime: userStats.firstLoginTime ?? 0,
      lastLoginTime: userStats.lastLoginTime ?? userStats.lastLoginDate ?? 0,
      lastLoginDate: userStats.lastLoginDate ?? userStats.lastLoginTime ?? 0,
    };

    return NextResponse.json(enhancedStats, { status: 200 });
  } catch (err) {
    console.error('获取用户个人统计失败:', err);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 },
    );
  }
}

// PUT 方法：记录用户登入时间
export async function PUT(request: NextRequest) {
  try {
    // 从 cookie 获取用户信息
    const auth = await requireUser(request);
    if (!auth.authInfo) return auth.response;
    const authInfo = auth.authInfo;

    const guardResult = await ensureUserAccessOrResponse(
      authInfo.username,
      authInfo.timestamp,
    );
    if ('response' in guardResult) {
      return guardResult.response;
    }

    const body = await request.json();
    const { loginTime } = body;

    if (!loginTime || typeof loginTime !== 'number') {
      return NextResponse.json(
        { error: '参数错误：需要 loginTime' },
        { status: 400 },
      );
    }

    // 获取当前用户统计数据
    const currentStats = await db.getUserPlayStat(authInfo.username);

    const loginCount = (currentStats.loginCount ?? 0) + 1;
    await db.updateUserLoginStats(
      authInfo.username,
      loginTime,
      loginCount === 1,
    );

    return NextResponse.json({
      success: true,
      message: '登入时间记录成功',
      loginTime,
      loginCount,
    });
  } catch (error) {
    console.error('PUT /api/user/my-stats - 记录登入时间失败:', error);
    return NextResponse.json(
      {
        error: '记录登入时间失败',
        details:
          process.env.NODE_ENV === 'development'
            ? (error as Error)?.message
            : undefined,
      },
      { status: 500 },
    );
  }
}

// 个人统计从续播记录派生。旧客户端直接修改统计时给出明确响应。
async function rejectStatsMutation(request: NextRequest) {
  const auth = await requireUser(request);
  if (!auth.authInfo) return auth.response;
  const guard = await ensureUserAccessOrResponse(
    auth.authInfo.username,
    auth.authInfo.timestamp,
  );
  if ('response' in guard) return guard.response;
  return NextResponse.json(
    { error: '统计由播放记录生成，不支持单独写入或清零' },
    { status: 405, headers: { Allow: 'GET, HEAD, PUT, OPTIONS' } },
  );
}

export { rejectStatsMutation as DELETE, rejectStatsMutation as POST };
