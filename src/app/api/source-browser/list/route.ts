import { NextRequest, NextResponse } from 'next/server';

import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import {
  checkGuestRateLimit,
  isSourceAllowedForRequest,
  requireGuestAccessOrResponse,
} from '@/lib/guest-source';
import { markRequestScoped } from '@/lib/request-scope';
import {
  fetchSourceVideoListMeta,
  SourceUpstreamError,
} from '@/lib/source-browser.server';
import { computeBrowserCacheControl } from '@/lib/source-browser-shared';

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const user = await resolveActiveRequestUser(request);
  if (!user) {
    const guestDenied = await requireGuestAccessOrResponse(null);
    if (guestDenied) return guestDenied;
    const rateLimited = await checkGuestRateLimit(request, 'list');
    if (rateLimited) return rateLimited;
  }

  const { searchParams } = new URL(request.url);
  const sourceKey = searchParams.get('source');
  const typeId = searchParams.get('type_id');
  const page = parseInt(searchParams.get('page') || '1', 10) || 1;

  if (!sourceKey || !typeId) {
    return NextResponse.json(
      { error: '缺少 source 或 type_id 参数' },
      { status: 400 },
    );
  }

  try {
    const source = await isSourceAllowedForRequest(
      user?.username ?? null,
      sourceKey,
    );
    if (!source) {
      return NextResponse.json(
        { error: user ? '你没有权限访问该资源源' : '访客仅可访问指定片源' },
        { status: 403 },
      );
    }

    const { result, freshUntil } = await fetchSourceVideoListMeta(
      source,
      typeId,
      page,
    );
    const cacheControl = computeBrowserCacheControl(freshUntil, 'private');

    return NextResponse.json(
      {
        items: result.items,
        meta: result.meta,
        source: { key: source.key, name: source.name },
      },
      { headers: { 'Cache-Control': cacheControl, Vary: 'Cookie' } },
    );
  } catch (error: unknown) {
    if (error instanceof SourceUpstreamError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (error instanceof Error && error.name === 'AbortError') {
      return NextResponse.json({ error: '请求超时' }, { status: 408 });
    }
    return NextResponse.json({ error: '获取列表失败' }, { status: 500 });
  }
}
