import { NextRequest, NextResponse } from 'next/server';

import { getAvailableApiSites } from '@/lib/config';
import { getGuestSources } from '@/lib/guest-source';
import { markRequestScoped } from '@/lib/request-scope';
import {
  authenticateSearchRequest,
  prioritizeSearchSites,
} from '@/lib/search-service';

// OrionTV 兼容接口
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const auth = await authenticateSearchRequest(request);
  if ('response' in auth) return auth.response;

  try {
    // 访客（未登录）仅限访客源集合；登录用户沿用原源范围
    const apiSites = await prioritizeSearchSites(
      auth.username
        ? await getAvailableApiSites(auth.username)
        : await getGuestSources(),
    );
    return NextResponse.json(apiSites, {
      headers: {
        'Cache-Control': 'private, no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: '获取资源失败' }, { status: 500 });
  }
}
