export interface SourceSiteItem {
  key: string;
  name: string;
  api: string;
}

export interface SourceCategoryItem {
  type_id: string | number;
  type_name: string;
}

export interface SourceVideoItem {
  id: string;
  title: string;
  poster: string;
  year: string;
  type_name: string;
  remarks: string;
}

export interface SourceVideoListMeta {
  page: number;
  pagecount: number;
  total: number;
  limit: number;
}

export interface SourceVideoListResult {
  items: SourceVideoItem[];
  meta: SourceVideoListMeta;
}

export interface GuestHomeInitialData {
  source: SourceSiteItem;
  categories: SourceCategoryItem[];
  initialCategory: string | number | '';
  initialList?: SourceVideoListResult;
}

export const ADULT_DEFAULT_CATEGORY_NAME = 'AI短剧';

/**
 * 依据服务端缓存的「下次刷新时间」生成浏览器缓存头（提前 1 分钟过期）：
 * 浏览器在 max-age 内直接复用本地缓存，不再重复请求服务器。
 * freshUntil 缺失或已过期时返回 no-store，避免把空/过期数据缓存住。
 */
export function computeBrowserCacheControl(
  freshUntil: number,
  visibility: 'public' | 'private',
): string {
  if (!freshUntil || freshUntil <= Date.now()) {
    return 'no-store';
  }
  const maxAge = Math.max(0, Math.floor((freshUntil - Date.now()) / 1000) - 60);
  if (maxAge <= 0) {
    return 'no-store';
  }
  return `${visibility}, max-age=${maxAge}`;
}

/** 选择默认分类：黄果模块优先命中「AI短剧」，否则回退首项 */
export function pickDefaultSourceCategory(
  categories: SourceCategoryItem[],
  isAdultModule: boolean,
): SourceCategoryItem | undefined {
  if (categories.length === 0) return undefined;
  if (isAdultModule) {
    const preferred = categories.find(
      (c) => c.type_name === ADULT_DEFAULT_CATEGORY_NAME,
    );
    if (preferred) return preferred;
  }
  return categories[0];
}
