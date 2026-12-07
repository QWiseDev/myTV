import { NextRequest, NextResponse } from 'next/server';

import { getConfig } from '@/lib/config';
import { markRequestScoped } from '@/lib/request-scope';
import { requireActiveUser } from '@/lib/user-access';

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const activeUser = await requireActiveUser(request);
    if (activeUser.response) return activeUser.response;

    const config = await getConfig();

    if (!config) {
      return NextResponse.json({ error: '配置未找到' }, { status: 404 });
    }

    if (!config.LiveConfig) {
      return NextResponse.json(
        {
          success: true,
          data: [],
          message: 'LiveConfig 不存在',
          timestamp: new Date().toISOString(),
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
    }

    const liveSources = config.LiveConfig.filter((source) => !source.disabled);

    return NextResponse.json(
      {
        success: true,
        data: liveSources,
        timestamp: new Date().toISOString(),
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
    console.error('[API-SOURCES] 获取直播源失败:', error);
    return NextResponse.json({ error: '获取直播源失败' }, { status: 500 });
  }
}
