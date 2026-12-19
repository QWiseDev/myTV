import { NextRequest, NextResponse } from 'next/server';

import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import {
  checkGuestRateLimit,
  isSourceAllowedForRequest,
  requireGuestAccessOrResponse,
} from '@/lib/guest-source';
import { markRequestScoped } from '@/lib/request-scope';
import {
  getBrowsableCategories,
  readCachedSourceCategories,
} from '@/lib/source-browser.server';
import { computeBrowserCacheControl } from '@/lib/source-browser-shared';

// 强制动态渲染，避免在构建时预生成
// 优先单源读取，未初始化时仅补齐已授权的当前源。
// Cache-Control 按缓存下次刷新时间 - 1 分钟派生，浏览器窗口内不再重复请求
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const user = await resolveActiveRequestUser(request);
  if (!user) {
    const guestDenied = await requireGuestAccessOrResponse(null);
    if (guestDenied) return guestDenied;
    const rateLimited = await checkGuestRateLimit(request, 'categories');
    if (rateLimited) return rateLimited;
  }

  const { searchParams } = new URL(request.url);
  const sourceKey = searchParams.get('source');

  if (!sourceKey) {
    return NextResponse.json({ error: '缺少 source 参数' }, { status: 400 });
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

    const cached = await readCachedSourceCategories(source);
    const expired =
      !cached.categories.length && cached.freshUntil <= Date.now();
    const { categories, freshUntil } = expired
      ? ((await getBrowsableCategories([source])).get(source.key) ?? cached)
      : cached;
    const cacheControl = computeBrowserCacheControl(freshUntil, 'private');

    return NextResponse.json(
      { categories },
      { headers: { 'Cache-Control': cacheControl, Vary: 'Cookie' } },
    );
  } catch {
    return NextResponse.json({ error: '获取分类失败' }, { status: 500 });
  }
}
