export type Source = {
  key: string;
  name: string;
  api: string;
};

export type Category = {
  type_id: string | number;
  type_name: string;
};

export type Item = {
  id: string;
  title: string;
  poster: string;
  year: string;
  type_name?: string;
  remarks?: string;
};

export type SortBy =
  | 'default'
  | 'title-asc'
  | 'title-desc'
  | 'year-asc'
  | 'year-desc';

export type BrowseMode = 'category' | 'search';

export type SourceBrowserPreselect = {
  source: string;
  typeId: string;
  typeName: string;
  homeCategory: string;
};

export type BangumiTag = { name: string };

export type BangumiInfoboxValue =
  | string
  | { v: string }
  | Array<string | { v: string }>;

export type BangumiInfoboxEntry = {
  key: string;
  value: BangumiInfoboxValue;
};

export type BangumiSubject = {
  name?: string;
  name_cn?: string;
  date?: string;
  rating?: { score?: number };
  tags?: BangumiTag[];
  infobox?: BangumiInfoboxEntry[];
  summary?: string;
};

// 排序页签（爱奇艺片库式文字 tab，替代原 select）
export const SORT_OPTIONS = [
  { value: 'default', label: '综合排序' },
  { value: 'year-desc', label: '年份最新' },
  { value: 'year-asc', label: '年份最早' },
  { value: 'title-asc', label: '标题 A→Z' },
  { value: 'title-desc', label: '标题 Z→A' },
] as const;

// 执行一次分析埋点，任何异常只打印警告，不影响主功能
export function trackAnalyticsSafely(fn: () => void) {
  try {
    fn();
  } catch (analyticsError) {
    // 忽略分析错误，避免影响主要功能
    console.warn('Analytics error:', analyticsError);
  }
}

// 统一提取错误文案：Error 实例取 message，否则使用默认文案
export function toErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
