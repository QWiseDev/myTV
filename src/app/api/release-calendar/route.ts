import { NextRequest, NextResponse } from 'next/server';

import { requireUser } from '@/lib/auth';
import { CalendarCacheManager } from '@/lib/calendar-cache';
import { canCompute } from '@/lib/deployment.server';
import { enrichReleaseMetadata } from '@/lib/release-calendar-metadata';
import {
  buildReleaseCalendar,
  isCalendarDate,
  scrapeReleaseSources,
} from '@/lib/release-calendar-scraper';
import { markRequestScoped } from '@/lib/request-scope';
import type { ReleaseCalendarItem, ReleaseCalendarResult } from '@/lib/types';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

type ReleaseType = ReleaseCalendarItem['type'];
const typeLabels = { movie: '电影', tv: '电视剧' };

async function checkAccess(request: NextRequest) {
  const auth = await requireUser(request);
  if (!auth.authInfo) return auth.response;
  const guard = await ensureUserAccessOrResponse(
    auth.authInfo.username,
    auth.authInfo.timestamp,
  );
  return 'response' in guard ? guard.response : null;
}

async function refreshCalendar() {
  const sources = await scrapeReleaseSources();
  const failedTypes = (['movie', 'tv'] as const).filter(
    (type) => sources[type] === null,
  );
  const calendar = buildReleaseCalendar([
    ...(sources.movie ?? []),
    ...(sources.tv ?? []),
  ]);
  const cacheUpdated =
    failedTypes.length === 0 &&
    (await CalendarCacheManager.saveCalendarData(calendar));
  return { calendar, failedTypes, cacheUpdated };
}

let pendingRefresh: ReturnType<typeof refreshCalendar> | undefined;

function getFreshCalendar() {
  pendingRefresh ??= refreshCalendar().finally(() => {
    pendingRefresh = undefined;
  });
  return pendingRefresh;
}

function sourceError(failedTypes: ReleaseType[]) {
  const label = failedTypes.map((type) => typeLabels[type]).join('、');
  return NextResponse.json(
    { error: `${label}上映日程暂时无法获取，请稍后重试` },
    { status: 502 },
  );
}

function invalid(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

function parseQuery(params: URLSearchParams) {
  const type = params.get('type') || null;
  if (type !== null && type !== 'movie' && type !== 'tv')
    return invalid('type 参数必须是 movie 或 tv');
  const limit = params.get('limit');
  const offset = params.get('offset') ?? '0';
  if (
    limit !== null &&
    (!/^\d+$/.test(limit) ||
      !Number.isSafeInteger(Number(limit)) ||
      Number(limit) < 1)
  ) {
    return invalid('limit 必须是正整数');
  }
  if (!/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset)))
    return invalid('offset 必须是非负整数');
  const dateFrom = params.get('dateFrom');
  const dateTo = params.get('dateTo');
  if (
    (dateFrom && !isCalendarDate(dateFrom)) ||
    (dateTo && !isCalendarDate(dateTo))
  ) {
    return invalid('日期必须是有效的 YYYY-MM-DD');
  }
  if (dateFrom && dateTo && dateFrom > dateTo)
    return invalid('开始日期不能晚于结束日期');
  return {
    type,
    region: params.get('region'),
    genre: params.get('genre'),
    dateFrom,
    dateTo,
    limit: limit === null ? undefined : Number(limit),
    offset: Number(offset),
  } as const;
}

export async function GET(request: NextRequest) {
  await markRequestScoped();
  const denied = await checkAccess(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const query = parseQuery(params);
  if (query instanceof NextResponse) return query;
  try {
    const refresh = params.get('refresh') === 'true' || params.has('nocache');
    const worker = await canCompute();
    const cached =
      worker && refresh ? null : await CalendarCacheManager.getCalendarData();
    let result: ReleaseCalendarResult;
    if (cached) {
      result = buildReleaseCalendar(cached.items);
    } else {
      if (!worker)
        return NextResponse.json(
          { error: '日程缓存尚未就绪' },
          { status: 503 },
        );
      const { calendar, failedTypes } = await getFreshCalendar();
      if (
        failedTypes.length &&
        (!query.type || failedTypes.includes(query.type))
      ) {
        return sourceError(failedTypes);
      }
      result = calendar;
    }
    const { type, region, genre, dateFrom, dateTo, offset, limit } = query;
    const filtered = result.items.filter(
      (item) =>
        (!type || item.type === type) &&
        (!region || region === '全部' || item.region.includes(region)) &&
        (!genre || genre === '全部' || item.genre.includes(genre)) &&
        (!dateFrom || item.releaseDate >= dateFrom) &&
        (!dateTo || item.releaseDate <= dateTo),
    );
    const items = filtered.slice(
      offset,
      limit === undefined ? undefined : offset + limit,
    );
    return NextResponse.json({
      items: worker
        ? await enrichReleaseMetadata(items, request.signal)
        : items,
      total: filtered.length,
      hasMore: offset + items.length < filtered.length,
      filters: result.filters,
    });
  } catch (error) {
    console.error('获取上映日程失败', error);
    return NextResponse.json({ error: '获取上映日程失败' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const denied = await checkAccess(request);
  if (denied) return denied;
  try {
    const { calendar, cacheUpdated, failedTypes } = await getFreshCalendar();
    if (failedTypes.length) return sourceError(failedTypes);
    return NextResponse.json(
      {
        success: cacheUpdated,
        message: cacheUpdated ? '发布日历缓存已刷新' : '发布日历缓存写入失败',
        itemCount: calendar.items.length,
        cacheUpdated,
      },
      { status: cacheUpdated ? 200 : 503 },
    );
  } catch (error) {
    console.error('刷新上映日程失败', error);
    return NextResponse.json({ error: '刷新上映日程失败' }, { status: 500 });
  }
}
