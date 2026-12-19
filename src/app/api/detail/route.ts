import { NextRequest, NextResponse } from 'next/server';

import { readDetail } from '@/lib/detail-cache.server';
import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import {
  checkGuestRateLimit,
  requireGuestAccessOrResponse,
  resolveAllowedSourceForRequest,
} from '@/lib/guest-source';
import { markRequestScoped } from '@/lib/request-scope';

function withAdultFlag(data: unknown, isAdult: boolean): unknown {
  if (!isAdult || !data || typeof data !== 'object') {
    return data;
  }
  return { ...(data as Record<string, unknown>), adult: true };
}

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const user = await resolveActiveRequestUser(request);
  if (!user) {
    const guestDenied = await requireGuestAccessOrResponse(null);
    if (guestDenied) return guestDenied;
    const rateLimited = await checkGuestRateLimit(request, 'detail');
    if (rateLimited) return rateLimited;
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const sourceCode = searchParams.get('source');

  if (!id || !sourceCode) {
    return NextResponse.json({ error: '缺少必要参数' }, { status: 400 });
  }

  if (!/^[\w-]+$/.test(id)) {
    return NextResponse.json({ error: '无效的视频ID格式' }, { status: 400 });
  }

  try {
    const resolvedSource = await resolveAllowedSourceForRequest(
      user?.username ?? null,
      sourceCode,
    );

    if (!resolvedSource) {
      // 访客仅允许访客源，其余来源按 403 拒绝；登录用户保持原 400 语义
      return NextResponse.json(
        { error: user ? '无效的API来源' : '访客仅可访问指定片源' },
        { status: user ? 400 : 403 },
      );
    }

    const { site: apiSite, isAdult } = resolvedSource;

    const { data } = await readDetail(
      apiSite,
      id,
      searchParams.get('refresh') === '1',
    );
    return NextResponse.json(withAdultFlag(data, isAdult), {
      headers: {
        'Cache-Control': isAdult ? 'private, no-store' : 'private, max-age=0',
        Vary: 'Cookie',
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500 },
    );
  }
}
