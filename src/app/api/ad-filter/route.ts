import { NextRequest, NextResponse } from 'next/server';

import { getConfig } from '@/lib/config';
import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import { requireGuestAccessOrResponse } from '@/lib/guest-source';
import { markRequestScoped } from '@/lib/request-scope';

export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    // 访客访问关闭时拒绝未登录请求（登录用户不受影响）
    const user = await resolveActiveRequestUser(request);
    if (!user) {
      const guestDenied = await requireGuestAccessOrResponse(null);
      if (guestDenied) return guestDenied;
    }

    const config = await getConfig();
    const { searchParams } = new URL(request.url);
    const full = searchParams.get('full') === 'true';
    const version = config.SiteConfig?.CustomAdFilterVersion || 0;

    if (full) {
      return NextResponse.json({
        code: config.SiteConfig?.CustomAdFilterCode || '',
        version,
      });
    }

    return NextResponse.json({ version });
  } catch (error) {
    console.error('获取去广告代码配置失败:', error);
    return NextResponse.json(
      {
        error: '获取配置失败',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}
