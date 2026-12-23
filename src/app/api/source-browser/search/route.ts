import { NextRequest, NextResponse } from 'next/server';

import { API_CONFIG } from '@/lib/config';
import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import {
  checkGuestRateLimit,
  isSourceAllowedForRequest,
  requireGuestAccessOrResponse,
} from '@/lib/guest-source';
import { markRequestScoped } from '@/lib/request-scope';
import { safeFetch } from '@/lib/url-safety';

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const user = await resolveActiveRequestUser(request);
  if (!user) {
    const guestDenied = await requireGuestAccessOrResponse(null);
    if (guestDenied) return guestDenied;
    const rateLimited = await checkGuestRateLimit(request, 'search');
    if (rateLimited) return rateLimited;
  }

  const { searchParams } = new URL(request.url);
  const sourceKey = searchParams.get('source');
  const q = searchParams.get('q');
  const rawPage = parseInt(searchParams.get('page') || '1', 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

  if (!sourceKey || !q) {
    return NextResponse.json(
      { error: '缺少 source 或 q 参数' },
      { status: 400 },
    );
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

    // 常见搜索参数：ac=videolist&wd=<kw>&pg=<page>
    const url = `${source.api}?ac=videolist&wd=${encodeURIComponent(
      q,
    )}&pg=${page}`;
    const res = await safeFetch(url, {
      allowHttp: true,
      headers: API_CONFIG.search.headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      return NextResponse.json(
        { error: `上游返回错误: ${res.status}` },
        { status: res.status },
      );
    }
    type AppleCMSItem = {
      vod_id?: string | number;
      id?: string | number;
      vod_name?: string;
      title?: string;
      vod_pic?: string;
      pic?: string;
      vod_year?: string;
      year?: string;
      type_name?: string;
      vod_remarks?: string;
      remarks?: string;
    };
    type AppleCMSVideoListResponse = {
      list?: AppleCMSItem[];
      data?: AppleCMSItem[];
      page?: number | string;
      pagecount?: number | string;
      pageCount?: number | string;
      total?: number | string;
      limit?: number | string;
      pageSize?: number | string;
    };
    const data = (await res.json()) as AppleCMSVideoListResponse;
    const list: AppleCMSItem[] = Array.isArray(data.list)
      ? data.list
      : Array.isArray(data.data)
        ? data.data
        : [];
    const items = list
      .map((r) => ({
        id: String(r.vod_id ?? r.id ?? ''),
        title: String(r.vod_name ?? r.title ?? ''),
        poster: String(r.vod_pic ?? r.pic ?? ''),
        year: String(r.vod_year ?? r.year ?? ''),
        type_name: String(r.type_name ?? ''),
        remarks: String(r.vod_remarks ?? r.remarks ?? ''),
      }))
      .filter((r) => r.id && r.title);

    const meta = {
      page: Number(data.page ?? page),
      pagecount: Number(data.pagecount ?? data.pageCount ?? 1),
      total: Number(data.total ?? items.length),
      limit: Number(data.limit ?? data.pageSize ?? 0),
    };

    return NextResponse.json({
      items,
      meta,
      source: { key: source.key, name: source.name },
    });
  } catch (error: unknown) {
    if (
      error instanceof Error &&
      (error.name === 'AbortError' || error.name === 'TimeoutError')
    ) {
      return NextResponse.json({ error: '请求超时' }, { status: 408 });
    }
    return NextResponse.json({ error: '搜索失败' }, { status: 500 });
  }
}
