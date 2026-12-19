import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { canCompute } from '@/lib/deployment.server';
import { refreshEnabledLiveChannels } from '@/lib/live';

// 强制动态渲染，避免在构建时预生成
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if ('response' in admin) return admin.response;
    const config = admin.config;
    if (!(await canCompute()))
      return Response.json({ error: '请在任务执行节点操作' }, { status: 403 });

    const summary = await refreshEnabledLiveChannels(config, {
      ignoreCooldown: true,
    });
    const success = summary.failedCount === 0;
    return NextResponse.json(
      {
        success,
        error: success ? undefined : '部分直播源刷新失败',
        message: success ? '直播源刷新成功' : '部分直播源刷新失败',
        summary,
      },
      { status: success ? 200 : 502 },
    );
  } catch (error) {
    console.error('直播源刷新失败:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '刷新失败' },
      { status: 500 },
    );
  }
}
