import { NextRequest, NextResponse } from 'next/server';

import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import { getGuestHomeAggregatedRows } from '@/lib/guest-home.server';
import {
  checkGuestRateLimit,
  requireGuestAccessOrResponse,
} from '@/lib/guest-source';
import { markRequestScoped } from '@/lib/request-scope';
import { computeBrowserCacheControl } from '@/lib/source-browser-shared';

/**
 * 访客首页聚合分类行：优先命中 cron 生产的 Redis 聚合缓存（毫秒级），
 * miss 时现场聚合（复用各源 SWR 列表缓存）并回写。多源条目已跨源去重并标注来源。
 */
export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const user = await resolveActiveRequestUser(request);
    if (!user) {
      const guestDenied = await requireGuestAccessOrResponse(null);
      if (guestDenied) return guestDenied;
      const rateLimited = await checkGuestRateLimit(request, 'guest-home');
      if (rateLimited) return rateLimited;
    }

    const { rows, freshUntil } = await getGuestHomeAggregatedRows();
    const cacheControl = computeBrowserCacheControl(freshUntil, 'private');
    return NextResponse.json(
      { categoryRows: rows },
      { headers: { 'Cache-Control': cacheControl, Vary: 'Cookie' } },
    );
  } catch {
    return NextResponse.json({ error: '获取聚合内容失败' }, { status: 500 });
  }
}
