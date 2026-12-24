import { NextRequest, NextResponse } from 'next/server';

import { requireAiUser } from '@/lib/ai-agent/access.server';
import { checkAiRateLimit } from '@/lib/ai-agent/rate-limit.server';
import { AI_NO_STORE_HEADERS as NO_STORE_HEADERS } from '@/lib/ai-agent/request.server';
import { performWebSearch } from '@/lib/ai-agent/web-search.server';

export async function POST(request: NextRequest) {
  try {
    const access = await requireAiUser(request);
    if (access instanceof Response) return access;

    const adminConfig = access.config;
    if (!adminConfig.AIRecommendConfig?.enabled) {
      return NextResponse.json(
        { error: 'AI 功能未启用' },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const rateLimited = await checkAiRateLimit(access.username);
    if (rateLimited) return rateLimited;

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

    const result = await performWebSearch(query, limit, request.signal);
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (request.signal.aborted) return new NextResponse(null, { status: 499 });
    if (error instanceof Error && error.name === 'TimeoutError') {
      return NextResponse.json(
        { error: '联网搜索超时，请稍后重试' },
        { status: 504, headers: NO_STORE_HEADERS },
      );
    }
    console.error('[ai-agent/web-search] failed:', error);
    return NextResponse.json(
      { error: '联网搜索失败，请稍后重试' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
