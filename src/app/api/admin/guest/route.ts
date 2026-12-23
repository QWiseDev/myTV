import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { clearConfigCache, mutateAdminConfig } from '@/lib/config';
import { db } from '@/lib/db';

/** 访客源数量上限：防止误存超大集合拖慢聚合与搜索 */
const MAX_GUEST_SOURCES = 20;

// 强制动态渲染，避免在构建时预生成
export async function POST(request: NextRequest) {
  const admin = await requireAdmin(request);
  if ('response' in admin) return admin.response;

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 },
      );
    }

    const { enabled, sources } = body as {
      enabled: unknown;
      sources: unknown;
    };

    // 参数校验
    if (typeof enabled !== 'boolean') {
      return NextResponse.json(
        { error: 'Invalid enabled value' },
        { status: 400 },
      );
    }
    if (!Array.isArray(sources)) {
      return NextResponse.json(
        { error: 'Invalid sources value' },
        { status: 400 },
      );
    }

    // 源 key 归一化与保存均在 mutateAdminConfig 内基于最新配置原子执行
    let tooManySources = false;
    await mutateAdminConfig((adminConfig) => {
      tooManySources = false;
      const knownKeys = new Set(
        adminConfig.SourceConfig.filter((s) => !s.adult).map((s) => s.key),
      );
      const normalizedSources: string[] = [];
      const seen = new Set<string>();
      for (const raw of sources) {
        if (typeof raw !== 'string') continue;
        const key = raw.trim();
        if (!key || seen.has(key) || !knownKeys.has(key)) continue;
        seen.add(key);
        normalizedSources.push(key);
      }
      if (normalizedSources.length > MAX_GUEST_SOURCES) {
        tooManySources = true;
        return;
      }

      adminConfig.GuestConfig = {
        enabled,
        sources: normalizedSources,
      };
    });

    if (tooManySources) {
      return NextResponse.json(
        { error: `访客源最多 ${MAX_GUEST_SOURCES} 个` },
        { status: 400 },
      );
    }

    // 清除配置缓存，强制下次重新从数据库读取
    clearConfigCache();

    // 访客源集合变化时清掉聚合缓存，让新源立即生效（否则最多等 cron 1 小时）
    try {
      await db.deleteCache('guest-home-rows');
    } catch {
      // 缓存清理失败不阻塞保存，TTL 3h 兜底
    }

    return NextResponse.json(
      { success: true },
      {
        headers: {
          'Cache-Control': 'no-store', // 不缓存结果
        },
      },
    );
  } catch (error) {
    console.error('Save guest config error:', error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Internal server error',
      },
      { status: 500 },
    );
  }
}
