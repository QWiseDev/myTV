import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { resetConfig } from '@/lib/config';
import { getRequestOrigin } from '@/lib/url-safety';

export const runtime = 'nodejs';

function isSameOriginMutation(request: NextRequest): boolean {
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (
    secFetchSite &&
    secFetchSite !== 'same-origin' &&
    secFetchSite !== 'none'
  ) {
    return false;
  }
  const origin = request.headers.get('origin');
  if (origin) {
    const expectedOrigin = getRequestOrigin(request);
    if (expectedOrigin && origin !== expectedOrigin) {
      return false;
    }
  }
  return true;
}

// 强制动态渲染，避免在构建时预生成
export async function POST(request: NextRequest) {
  if (!isSameOriginMutation(request)) {
    return NextResponse.json({ error: '跨站请求被拒绝' }, { status: 403 });
  }

  const admin = await requireAdmin(request, {
    ownerOnly: true,
    forbiddenMessage: '仅支持站长重置配置',
  });
  if (admin.response) return admin.response;

  try {
    await resetConfig();

    return NextResponse.json(
      { ok: true },
      {
        headers: {
          'Cache-Control': 'no-store', // 管理员配置不缓存
        },
      },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error: '重置管理员配置失败',
        details: (error as Error).message,
      },
      { status: 500 },
    );
  }
}
