import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { clearConfigCache, getConfig } from '@/lib/config';
import { markRequestScoped } from '@/lib/request-scope';

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const admin = await requireAdmin(request, {
      forbiddenMessage: '仅管理员可强制刷新直播源配置',
    });
    if ('response' in admin) return admin.response;

    clearConfigCache();
    const config = await getConfig();

    if (!config) {
      return NextResponse.json({ error: '配置未找到' }, { status: 404 });
    }

    const liveSources = (config.LiveConfig || []).filter(
      (source) => !source.disabled,
    );

    return NextResponse.json(
      {
        success: true,
        data: liveSources,
        timestamp: new Date().toISOString(),
        forced: true,
        message: '强制刷新数据',
      },
      {
        headers: {
          'Cache-Control':
            'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, s-maxage=0',
          Pragma: 'no-cache',
          Expires: '0',
        },
      },
    );
  } catch (error) {
    console.error('[API-FORCE] 获取直播源失败:', error);
    return NextResponse.json({ error: '获取直播源失败' }, { status: 500 });
  }
}
