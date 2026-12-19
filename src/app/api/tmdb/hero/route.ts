import { NextRequest, NextResponse } from 'next/server';

import { managed } from '@/lib/deployment.server';
import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import {
  checkGuestRateLimit,
  requireGuestAccessOrResponse,
} from '@/lib/guest-source';
import { resolveHeroInfoByTitle } from '@/lib/hero-info.server';
import { markRequestScoped } from '@/lib/request-scope';

const MAX_TITLES = 8;

// 强制动态渲染，避免在构建时预生成
/**
 * 首页 Banner 增强信息批量查询：?title=xx&year=xx&doubanId=xx...
 * 优先走 TMDB（片名清洗 + 无字横图 + 分集剧照），无横图时自动降级豆瓣横版高清剧照。
 * 返回 { info: { [title]: TMDBHeroInfo | null } }
 */
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const user = await resolveActiveRequestUser(request);
  if (!user) {
    const guestDenied = await requireGuestAccessOrResponse(null);
    if (guestDenied) return guestDenied;
    const rateLimited = await checkGuestRateLimit(request, 'tmdb-hero');
    if (rateLimited) return rateLimited;
  }

  const { searchParams } = new URL(request.url);
  const allTitles = searchParams.getAll('title');
  const titles = allTitles.slice(0, MAX_TITLES);
  // 客户端每个 title 都会配一个 year / doubanId（缺失传空串），保证按下标对齐
  const years = searchParams.getAll('year');
  const doubanIds = searchParams.getAll('doubanId');
  const yearsAligned = years.length === allTitles.length;
  const doubanIdsAligned = doubanIds.length === allTitles.length;

  if (titles.length === 0 || titles.some((title) => !title.trim())) {
    return NextResponse.json(
      { error: '缺少必要参数: title（可重复传多个）' },
      { status: 400 },
    );
  }

  try {
    const entries = await Promise.all(
      titles.map(async (title, index) => {
        try {
          const year = yearsAligned ? years[index]?.trim() : '';
          const rawDoubanId = doubanIdsAligned ? doubanIds[index]?.trim() : '';
          const parsedDoubanId =
            rawDoubanId && /^\d+$/.test(rawDoubanId)
              ? Number(rawDoubanId)
              : undefined;
          const info = await resolveHeroInfoByTitle(
            title,
            year || undefined,
            parsedDoubanId,
          );
          return [title, info] as const;
        } catch (error) {
          console.error(`[Banner横图] 查询失败: ${title}`, error);
          return [title, null] as const;
        }
      }),
    );

    const result = {
      info: Object.fromEntries(entries) as Record<
        string,
        {
          backdrop: string;
          overview: string;
          tagline?: string;
          genres: string[];
          cast: string[];
          director?: string;
        } | null
      >,
    };

    // 浏览器私有缓存 1 小时：内容随服务端 24h 缓存更新，避免共享缓存穿透访客开关
    return NextResponse.json(result, {
      headers: {
        'Cache-Control': managed()
          ? 'private, no-store'
          : 'private, max-age=3600, stale-while-revalidate=86400',
        Vary: 'Cookie',
      },
    });
  } catch (error) {
    console.error('[Banner横图API] 批量查询失败:', (error as Error).message);
    return NextResponse.json(
      { error: 'Banner横图查询失败', details: (error as Error).message },
      { status: 500 },
    );
  }
}
