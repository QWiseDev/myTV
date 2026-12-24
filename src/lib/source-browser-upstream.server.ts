import { API_CONFIG, type ApiSite } from '@/lib/config';
import type {
  SourceCategoryItem,
  SourceVideoListResult,
} from '@/lib/source-browser-shared';
import { readResponseTextWithLimit } from '@/lib/url-safety';

type AppleCMSClass = {
  type_id?: string | number;
  typeid?: string | number;
  id?: string | number;
  type_name?: string;
  typename?: string;
  name?: string;
};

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
  vod_time?: string;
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

const MAX_UPSTREAM_JSON_BYTES = 8 * 1024 * 1024; // 8MB 响应体上限，防止恶意/超大 CMS 响应 OOM
const CATEGORY_VERIFY_MAX_ATTEMPTS = 6;

export class SourceUpstreamError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'SourceUpstreamError';
    this.status = status;
  }
}

async function parseJsonWithLimit<T>(res: Response): Promise<T> {
  if (
    res.body ||
    typeof res.arrayBuffer === 'function' ||
    typeof res.text === 'function'
  ) {
    const raw = await readResponseTextWithLimit(res, MAX_UPSTREAM_JSON_BYTES);
    return JSON.parse(raw) as T;
  }
  return (await res.json()) as T;
}

/**
 * 从上游拉取片源分类列表（苹果 CMS ac=list 协议）
 */
export async function loadCategoriesFromUpstream(
  source: ApiSite,
): Promise<SourceCategoryItem[]> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${source.api}?ac=list`, {
      headers: API_CONFIG.search.headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new SourceUpstreamError(res.status, `上游返回错误: ${res.status}`);
    }
    const data = await parseJsonWithLimit<{ class?: AppleCMSClass[] }>(res);
    const classes: AppleCMSClass[] = Array.isArray(data.class)
      ? data.class
      : [];
    return classes
      .map((c) => ({
        type_id: c.type_id ?? c.typeid ?? c.id,
        type_name: c.type_name ?? c.typename ?? c.name,
      }))
      .filter(
        (c): c is SourceCategoryItem =>
          c.type_id !== undefined &&
          c.type_id !== null &&
          String(c.type_id).trim() !== '' &&
          Boolean(c.type_name),
      );
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 从上游拉取片源分类下影片列表（苹果 CMS ac=videolist 协议）
 */
export async function loadVideoListFromUpstream(
  source: ApiSite,
  typeId: string,
  page: number,
): Promise<SourceVideoListResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  try {
    const url = `${source.api}?ac=videolist&t=${encodeURIComponent(
      typeId,
    )}&pg=${page}`;
    const res = await fetch(url, {
      headers: API_CONFIG.search.headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new SourceUpstreamError(res.status, `上游返回错误: ${res.status}`);
    }
    const data = await parseJsonWithLimit<AppleCMSVideoListResponse>(res);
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
        ...(r.vod_time ? { updatedAt: String(r.vod_time) } : {}),
      }))
      .filter((r) => r.id && r.title);

    return {
      items,
      meta: {
        page: Number(data.page ?? page),
        pagecount: Number(data.pagecount ?? data.pageCount ?? 1),
        total: Number(data.total ?? items.length),
        limit: Number(data.limit ?? data.pageSize ?? 0),
      },
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 定时任务核验单个源的分类能力：
 * 分类非空且存在一个有内容的一级分类（第 1 页列表非空），命中后将该分类提到首位。
 */
export async function verifySourceCategoriesFromUpstream(
  source: ApiSite,
  fetchFirstPage: (
    source: ApiSite,
    typeId: string,
  ) => Promise<{ result: SourceVideoListResult; freshUntil: number }>,
): Promise<{ categories: SourceCategoryItem[]; listWriteFailed: boolean }> {
  const invalid = { categories: [], listWriteFailed: false };
  let categories: SourceCategoryItem[];
  try {
    categories = await loadCategoriesFromUpstream(source);
  } catch {
    return invalid;
  }
  if (categories.length === 0) return invalid;

  const attempts = Math.min(categories.length, CATEGORY_VERIFY_MAX_ATTEMPTS);
  for (let i = 0; i < attempts; i += 1) {
    try {
      const { result, freshUntil } = await fetchFirstPage(
        source,
        String(categories[i].type_id),
      );
      if (result.items.length > 0) {
        // 命中的分类提到首位，保证默认分类与首屏落在有内容的分类上
        if (i > 0) categories.unshift(...categories.splice(i, 1));
        return { categories, listWriteFailed: freshUntil === 0 };
      }
    } catch {
      // 单分类探测失败继续尝试下一个，全部失败才判定为无效源
    }
  }
  return invalid;
}
