import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { checkSharedRateLimit } from '@/lib/rate-limit.server';
import { markRequestScoped } from '@/lib/request-scope';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

const ALLOWED_CACHE_PREFIXES = [
  'bangumi-',
  'douban-',
  'tmdb-',
  'danmu-',
  'danmaku-',
] as const;

const DEFAULT_CACHE_TTL_SECONDS = 24 * 60 * 60;
const MAX_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_CACHE_PAYLOAD_CHARS = 512 * 1024;
const CACHE_WRITE_LIMIT_PER_MIN = 120;
const SHARED_SELECTION_PREFIX = 'danmaku-shared-sel:';

function isAllowedCacheKeyOrPrefix(value: string): boolean {
  if (!value || value.length > 256 || /[\r\n\s*?[\]]/.test(value)) {
    return false;
  }
  return ALLOWED_CACHE_PREFIXES.some((prefix) => value.startsWith(prefix));
}

function isValidSharedSelectionPayload(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }
  const record = data as Record<string, unknown>;
  return (
    typeof record.episodeId === 'string' &&
    /^[\w-]{1,200}$/.test(record.episodeId) &&
    typeof record.title === 'string' &&
    record.title.trim().length > 0 &&
    record.title.length <= 300
  );
}

export async function GET(request: NextRequest) {
  await markRequestScoped();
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

    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key');

    if (!key) {
      return NextResponse.json({ error: 'Key is required' }, { status: 400 });
    }
    if (!isAllowedCacheKeyOrPrefix(key)) {
      return NextResponse.json({ error: 'Invalid cache key' }, { status: 400 });
    }

    // 现在可以安全地调用 db.getCache，Upstash 的 getCache 已经修复
    const data = await db.getCache(key);
    return NextResponse.json({ data });
  } catch (error) {
    console.error(
      `❌ API缓存错误 (key: ${request.nextUrl.searchParams.get('key')}):`,
      error,
    );
    console.error('错误详情:', {
      message: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
      name: error instanceof Error ? error.name : undefined,
    });
    return NextResponse.json({ data: null }, { status: 200 }); // 确保返回 200 而不是 500
  }
}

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

    const rate = await checkSharedRateLimit(
      `cache-write:${auth.authInfo.username}`,
      CACHE_WRITE_LIMIT_PER_MIN,
      60_000,
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { error: '缓存写入过于频繁，请稍后再试' },
        {
          status: 429,
          headers: { 'Retry-After': String(rate.retryAfterSeconds) },
        },
      );
    }

    const body = await request.json();
    const { key, data, expireSeconds } = body;

    if (!key || typeof key !== 'string') {
      return NextResponse.json({ error: 'Key is required' }, { status: 400 });
    }
    if (!isAllowedCacheKeyOrPrefix(key)) {
      return NextResponse.json({ error: 'Invalid cache key' }, { status: 400 });
    }
    if (
      key.startsWith(SHARED_SELECTION_PREFIX) &&
      !isValidSharedSelectionPayload(data)
    ) {
      return NextResponse.json(
        { error: 'Invalid shared danmaku selection' },
        { status: 400 },
      );
    }
    const serialized = JSON.stringify(data);
    if (!serialized || serialized.length > MAX_CACHE_PAYLOAD_CHARS) {
      return NextResponse.json(
        { error: 'Cache payload too large' },
        { status: 413 },
      );
    }

    const normalizedTtl =
      typeof expireSeconds === 'number' &&
      Number.isFinite(expireSeconds) &&
      expireSeconds > 0
        ? Math.min(Math.floor(expireSeconds), MAX_CACHE_TTL_SECONDS)
        : DEFAULT_CACHE_TTL_SECONDS;

    await db.setCache(key, data, normalizedTtl);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Set cache error:', error);
    return NextResponse.json({ error: 'Failed to set cache' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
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

    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key');
    const prefix = searchParams.get('prefix');

    if (prefix) {
      const admin = await requireAdmin(request, {
        forbiddenMessage: '仅管理员可按前缀批量清理缓存',
      });
      if (admin.response) return admin.response;

      if (!isAllowedCacheKeyOrPrefix(prefix)) {
        return NextResponse.json(
          { error: 'Invalid cache prefix' },
          { status: 400 },
        );
      }
      await db.clearCacheByPrefix(prefix);
    } else if (key) {
      if (!isAllowedCacheKeyOrPrefix(key)) {
        return NextResponse.json(
          { error: 'Invalid cache key' },
          { status: 400 },
        );
      }
      await db.deleteCache(key);
    } else {
      return NextResponse.json(
        { error: 'Key or prefix is required' },
        { status: 400 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete cache error:', error);
    return NextResponse.json(
      { error: 'Failed to delete cache' },
      { status: 500 },
    );
  }
}
