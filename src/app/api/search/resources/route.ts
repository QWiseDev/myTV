import { NextRequest, NextResponse } from 'next/server';

import { markRequestScoped } from '@/lib/request-scope';
import {
  authenticateSearchRequest,
  getRegularSearchSites,
  prioritizeSearchSites,
} from '@/lib/search-service';

// OrionTV 兼容接口
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const auth = await authenticateSearchRequest(request);
  if ('response' in auth) return auth.response;

  try {
    const apiSites = await prioritizeSearchSites(
      await getRegularSearchSites(auth.username),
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
