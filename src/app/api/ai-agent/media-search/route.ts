import { NextRequest, NextResponse } from 'next/server';

import {
  type MediaSearchParams,
  performMediaSearch,
} from '@/lib/ai-agent/media-search.server';
import { requireUser } from '@/lib/auth';
import { getConfig, hasSpecialFeaturePermission } from '@/lib/config';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

export const runtime = 'nodejs';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

const VALID_MEDIA_TYPES = new Set(['auto', 'movie', 'tv', 'person']);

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
    const includeComments =
      typeof body.includeComments === 'boolean' ? body.includeComments : true;

    if (!query && !doubanId) {
      return NextResponse.json(
        { error: '缺少参数 query 或 doubanId' },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const result = await performMediaSearch({
      query,
      doubanId,
      year,
      mediaType,
      seasonNumber,
      episodeNumber,
      includeComments,
    });

    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('[ai-agent/media-search] failed:', error);
    return NextResponse.json(
      { error: '影视资料查询失败，请稍后重试' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
