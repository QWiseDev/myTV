import { NextRequest, NextResponse } from 'next/server';

import { requireAiUser } from '@/lib/ai-agent/access.server';
import {
  type MediaSearchParams,
  performMediaSearch,
} from '@/lib/ai-agent/media-search.server';
import { checkAiRateLimit } from '@/lib/ai-agent/rate-limit.server';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

const VALID_MEDIA_TYPES = new Set(['auto', 'movie', 'tv', 'person']);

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

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body) {
      return NextResponse.json(
        { error: '请求体格式无效' },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const query = typeof body.query === 'string' ? body.query.trim() : '';
    const doubanId =
      typeof body.doubanId === 'number' &&
      Number.isFinite(body.doubanId) &&
      body.doubanId > 0
        ? Math.floor(body.doubanId)
        : undefined;
    const year = typeof body.year === 'string' ? body.year.trim() : undefined;
    const mediaType =
      typeof body.mediaType === 'string' &&
      VALID_MEDIA_TYPES.has(body.mediaType)
        ? (body.mediaType as MediaSearchParams['mediaType'])
        : 'auto';
    const seasonNumber =
      typeof body.seasonNumber === 'number' &&
      Number.isFinite(body.seasonNumber) &&
      body.seasonNumber > 0
        ? Math.floor(body.seasonNumber)
        : undefined;
    const episodeNumber =
      typeof body.episodeNumber === 'number' &&
      Number.isFinite(body.episodeNumber) &&
      body.episodeNumber > 0
        ? Math.floor(body.episodeNumber)
        : undefined;

    if (!query && !doubanId) {
      return NextResponse.json(
        { error: '缺少参数 query 或 doubanId' },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const result = await performMediaSearch(
      {
        query,
        doubanId,
        year,
        mediaType,
        seasonNumber,
        episodeNumber,
        includeComments: body.includeComments === true,
      },
      request.signal,
    );

    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('[ai-agent/media-search] failed:', error);
    return NextResponse.json(
      { error: '影视资料查询失败，请稍后重试' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
