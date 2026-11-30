import { NextRequest, NextResponse } from 'next/server';

import { performWebSearch } from '@/lib/ai-agent/web-search.server';
import { requireUser } from '@/lib/auth';
import { getConfig, hasSpecialFeaturePermission } from '@/lib/config';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

export const runtime = 'nodejs';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

export async function POST(request: NextRequest) {
  try {
    const auth = await requireUser(request);
    if (!auth.authInfo) return auth.response;

    const guardResult = await ensureUserAccessOrResponse(
      auth.authInfo.username,
      auth.authInfo.timestamp,
    );
    if ('response' in guardResult) {
      return guardResult.response;
    }

    const adminConfig = await getConfig();
    const hasPermission = await hasSpecialFeaturePermission(
      auth.authInfo.username,
      'ai-recommend',
      adminConfig,
    );
    if (!hasPermission) {
      return NextResponse.json(
        { error: '您无权使用 AI 助手功能' },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    if (!adminConfig.AIRecommendConfig?.enabled) {
      return NextResponse.json(
        { error: 'AI 功能未启用' },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const body = (await request.json().catch(() => null)) as {
      query?: unknown;
      limit?: unknown;
    } | null;
    const query = typeof body?.query === 'string' ? body.query.trim() : '';
    const limit =
      typeof body?.limit === 'number' && Number.isFinite(body.limit)
        ? body.limit
        : 6;

    if (!query) {
      return NextResponse.json(
        { error: '缺少搜索关键词 query' },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const result = await performWebSearch(query, limit);
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('[ai-agent/web-search] failed:', error);
    return NextResponse.json(
      { error: '联网搜索失败，请稍后重试' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
