import { dedupeInFlight } from '@/lib/dedupe-in-flight';
import {
  buildDoubanCategoryUrl,
  DOUBAN_RECENT_HOT_HOSTS,
  type DoubanRecentHotResponse,
  mapDoubanRecentHotItems,
} from '@/lib/douban-shared';
import type { DoubanItem, DoubanResult } from '@/lib/types';

import {
  DOUBAN_CACHE_EXPIRE,
  fetchJsonWithTimeout,
  fetchWithDoubanProxyFallback,
  getDoubanCache,
  getDoubanCacheKey,
  setDoubanCache,
} from './transport';

export interface DoubanCategoriesParams {
  kind: 'tv' | 'movie';
  category: string;
  type: string;
  pageLimit?: number;
  pageStart?: number;
}

export interface DoubanListParams {
  tag: string;
  type: string;
  pageLimit?: number;
  pageStart?: number;
}

export interface DoubanRecommendsParams {
  kind: 'tv' | 'movie';
  pageLimit?: number;
  pageStart?: number;
  category?: string;
  format?: string;
  label?: string;
  region?: string;
  year?: string;
  platform?: string;
  sort?: string;
}

interface DoubanListApiResponse {
  total: number;
  subjects: Array<{
    id: string;
    title: string;
    card_subtitle: string;
    cover: string;
    rate: string;
  }>;
}

interface DoubanRecommendApiResponse {
  total: number;
  items: Array<{
    id: string;
    title: string;
    year: string;
    type: string;
    pic: {
      large: string;
      normal: string;
    };
    rating: {
      value: number;
    };
  }>;
}

const pendingDoubanListRequests = new Map<string, Promise<DoubanResult>>();
const pendingDoubanRecommendRequests = new Map<string, Promise<DoubanResult>>();

function validateDoubanPagination(pageLimit: number, pageStart: number): void {
  if (pageLimit < 1 || pageLimit > 100) {
    throw new Error('pageLimit 必须在 1-100 之间');
  }
  if (pageStart < 0) {
    throw new Error('pageStart 不能小于 0');
  }
}

export async function fetchDoubanCategories(
  params: DoubanCategoriesParams,
  proxyUrl: string,
  useTencentCDN = false,
  useAliCDN = false,
  signal?: AbortSignal,
): Promise<DoubanResult> {
  const { kind, category, type, pageLimit = 20, pageStart = 0 } = params;

  if (!['tv', 'movie'].includes(kind)) {
    throw new Error('kind 参数必须是 tv 或 movie');
  }
  if (!category || !type) {
    throw new Error('category 和 type 参数不能为空');
  }
  validateDoubanPagination(pageLimit, pageStart);

  const host = useTencentCDN
    ? DOUBAN_RECENT_HOT_HOSTS.tencent
    : useAliCDN
      ? DOUBAN_RECENT_HOT_HOSTS.ali
      : DOUBAN_RECENT_HOT_HOSTS.default;
  const target = buildDoubanCategoryUrl(
    { kind, category, type, pageStart, pageLimit },
    host,
  );

  try {
    const doubanData = await fetchJsonWithTimeout<DoubanRecentHotResponse>(
      target,
      useTencentCDN || useAliCDN ? '' : proxyUrl,
      signal,
    );

    return {
      code: 200,
      message: '获取成功',
      list: mapDoubanRecentHotItems(doubanData),
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    throw new Error(`获取豆瓣分类数据失败: ${(error as Error).message}`, {
      cause: error,
    });
  }
}

async function fetchServerDoubanCategories(
  params: DoubanCategoriesParams,
  signal?: AbortSignal,
): Promise<DoubanResult> {
  const { kind, category, type, pageLimit = 20, pageStart = 0 } = params;
  const query = new URLSearchParams({
    kind,
    category,
    type,
    limit: String(pageLimit),
    start: String(pageStart),
  });
  const response = await fetch(`/api/douban/categories?${query.toString()}`, {
    signal,
  });
  if (response.ok === false) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`HTTP error! Status: ${response.status}`);
  }
  return response.json();
}

export async function getDoubanCategories(
  params: DoubanCategoriesParams,
  signal?: AbortSignal,
): Promise<DoubanResult> {
  const { kind, category, type, pageLimit = 20, pageStart = 0 } = params;

  const cacheKey = getDoubanCacheKey('categories', {
    kind,
    category,
    type,
    pageLimit,
    pageStart,
  });
  const cached = await getDoubanCache(cacheKey);
  if (cached) {
    return cached;
  }

  const result = await fetchWithDoubanProxyFallback(
    (proxyUrl, useTencentCDN, useAliCDN) =>
      fetchDoubanCategories(params, proxyUrl, useTencentCDN, useAliCDN, signal),
    () => fetchServerDoubanCategories(params, signal),
    signal,
  );

  // 本地缓存同步写入，远端回写不占用首页片单的加载时限。
  if (result.code === 200 && !signal?.aborted) {
    void setDoubanCache(cacheKey, result, DOUBAN_CACHE_EXPIRE.categories);
  }

  return result;
}

async function fetchServerDoubanList(
  params: DoubanListParams,
  signal?: AbortSignal,
): Promise<DoubanResult> {
  const { tag, type, pageLimit = 20, pageStart = 0 } = params;
  const query = new URLSearchParams({
    tag,
    type,
    pageSize: String(pageLimit),
    pageStart: String(pageStart),
  });
  const response = await fetch(`/api/douban?${query.toString()}`, { signal });
  if (response.ok === false) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`HTTP error! Status: ${response.status}`);
  }
  return response.json();
}

export async function fetchDoubanList(
  params: DoubanListParams,
  proxyUrl: string,
  useTencentCDN = false,
  useAliCDN = false,
  signal?: AbortSignal,
): Promise<DoubanResult> {
  const { tag, type, pageLimit = 20, pageStart = 0 } = params;

  if (!tag || !type) {
    throw new Error('tag 和 type 参数不能为空');
  }
  if (!['tv', 'movie'].includes(type)) {
    throw new Error('type 参数必须是 tv 或 movie');
  }
  validateDoubanPagination(pageLimit, pageStart);

  const baseUrl = useTencentCDN
    ? 'https://movie.douban.cmliussss.net/j/search_subjects'
    : useAliCDN
      ? 'https://movie.douban.cmliussss.com/j/search_subjects'
      : 'https://movie.douban.com/j/search_subjects';
  const query = new URLSearchParams({
    type,
    tag,
    sort: 'recommend',
    page_limit: String(pageLimit),
    page_start: String(pageStart),
  });
  const target = `${baseUrl}?${query.toString()}`;

  try {
    const doubanData = await fetchJsonWithTimeout<DoubanListApiResponse>(
      target,
      useTencentCDN || useAliCDN ? '' : proxyUrl,
      signal,
    );

    const subjects = Array.isArray(doubanData?.subjects)
      ? doubanData.subjects
      : [];
    const list: DoubanItem[] = subjects.map((item) => ({
      id: item.id,
      title: item.title,
      poster: item.cover,
      rate: item.rate,
      year: item.card_subtitle?.match(/(\d{4})/)?.[1] || '',
    }));

    return {
      code: 200,
      message: '获取成功',
      list,
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    throw new Error(`获取豆瓣列表数据失败: ${(error as Error).message}`, {
      cause: error,
    });
  }
}

export async function getDoubanList(
  params: DoubanListParams,
  signal?: AbortSignal,
): Promise<DoubanResult> {
  const { tag, type, pageLimit = 20, pageStart = 0 } = params;

  const cacheKey = getDoubanCacheKey('lists', {
    tag,
    type,
    pageLimit,
    pageStart,
  });
  const cached = await getDoubanCache(cacheKey);
  if (cached) {
    return cached;
  }

  const run = async (): Promise<DoubanResult> => {
    const result = await fetchWithDoubanProxyFallback(
      (proxyUrl, useTencentCDN, useAliCDN) =>
        fetchDoubanList(params, proxyUrl, useTencentCDN, useAliCDN, signal),
      () => fetchServerDoubanList(params, signal),
      signal,
    );

    if (result.code === 200 && !signal?.aborted) {
      await setDoubanCache(cacheKey, result, DOUBAN_CACHE_EXPIRE.lists);
    }

    return result;
  };

  if (signal) {
    return run();
  }
  return dedupeInFlight(pendingDoubanListRequests, cacheKey, run);
}

async function fetchServerDoubanRecommends(
  params: DoubanRecommendsParams,
  signal?: AbortSignal,
): Promise<DoubanResult> {
  const {
    kind,
    pageLimit = 20,
    pageStart = 0,
    category,
    format,
    label,
    region,
    year,
    platform,
    sort,
  } = params;
  const query = new URLSearchParams({
    kind,
    limit: String(pageLimit),
    start: String(pageStart),
  });
  if (category) query.set('category', category);
  if (format) query.set('format', format);
  if (region) query.set('region', region);
  if (year) query.set('year', year);
  if (platform) query.set('platform', platform);
  if (sort) query.set('sort', sort);
  if (label) query.set('label', label);

  const response = await fetch(`/api/douban/recommends?${query.toString()}`, {
    signal,
  });
  if (response.ok === false) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`HTTP error! Status: ${response.status}`);
  }
  return response.json();
}

async function fetchDoubanRecommends(
  params: DoubanRecommendsParams,
  proxyUrl: string,
  useTencentCDN = false,
  useAliCDN = false,
  signal?: AbortSignal,
): Promise<DoubanResult> {
  const { kind, pageLimit = 20, pageStart = 0 } = params;
  const category = params.category === 'all' ? '' : params.category;
  const format = params.format === 'all' ? '' : params.format;
  const label = params.label === 'all' ? '' : params.label;
  const region = params.region === 'all' ? '' : params.region;
  const year = params.year === 'all' ? '' : params.year;
  const platform = params.platform === 'all' ? '' : params.platform;
  const sort = params.sort === 'T' ? '' : params.sort;

  const selectedCategories: Record<string, string> = { 类型: category || '' };
  if (format) selectedCategories['形式'] = format;
  if (region) selectedCategories['地区'] = region;

  const tags: string[] = [];
  if (category) tags.push(category);
  if (!category && format) tags.push(format);
  if (label) tags.push(label);
  if (region) tags.push(region);
  if (year) tags.push(year);
  if (platform) tags.push(platform);

  const baseUrl = useTencentCDN
    ? `https://m.douban.cmliussss.net/rexxar/api/v2/${kind}/recommend`
    : useAliCDN
      ? `https://m.douban.cmliussss.com/rexxar/api/v2/${kind}/recommend`
      : `https://m.douban.com/rexxar/api/v2/${kind}/recommend`;
  const reqParams = new URLSearchParams();
  reqParams.append('refresh', '0');
  reqParams.append('start', pageStart.toString());
  reqParams.append('count', pageLimit.toString());
  reqParams.append('selected_categories', JSON.stringify(selectedCategories));
  reqParams.append('uncollect', 'false');
  reqParams.append('score_range', '0,10');
  reqParams.append('tags', tags.join(','));
  if (sort) {
    reqParams.append('sort', sort);
  }
  const target = `${baseUrl}?${reqParams.toString()}`;
  try {
    const doubanData = await fetchJsonWithTimeout<DoubanRecommendApiResponse>(
      target,
      useTencentCDN || useAliCDN ? '' : proxyUrl,
      signal,
    );

    const items = Array.isArray(doubanData?.items) ? doubanData.items : [];
    const list: DoubanItem[] = items
      .filter((item) => item.type === 'movie' || item.type === 'tv')
      .map((item) => ({
        id: item.id,
        title: item.title,
        poster: item.pic?.normal || item.pic?.large || '',
        rate: item.rating?.value ? item.rating.value.toFixed(1) : '',
        year: item.year,
      }));

    return {
      code: 200,
      message: '获取成功',
      list,
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    throw new Error(`获取豆瓣推荐数据失败: ${(error as Error).message}`, {
      cause: error,
    });
  }
}

export async function getDoubanRecommends(
  params: DoubanRecommendsParams,
  signal?: AbortSignal,
): Promise<DoubanResult> {
  const {
    kind,
    pageLimit = 20,
    pageStart = 0,
    category,
    format,
    label,
    region,
    year,
    platform,
    sort,
  } = params;

  const cacheKey = getDoubanCacheKey('recommends', {
    kind,
    pageLimit,
    pageStart,
    category,
    format,
    label,
    region,
    year,
    platform,
    sort,
  });
  const cached = await getDoubanCache(cacheKey);
  if (cached) {
    return cached;
  }

  const run = async (): Promise<DoubanResult> => {
    const result = await fetchWithDoubanProxyFallback(
      (proxyUrl, useTencentCDN, useAliCDN) =>
        fetchDoubanRecommends(
          params,
          proxyUrl,
          useTencentCDN,
          useAliCDN,
          signal,
        ),
      () => fetchServerDoubanRecommends(params, signal),
      signal,
    );

    if (result.code === 200 && !signal?.aborted) {
      await setDoubanCache(cacheKey, result, DOUBAN_CACHE_EXPIRE.recommends);
    }

    return result;
  };

  if (signal) {
    return run();
  }
  return dedupeInFlight(pendingDoubanRecommendRequests, cacheKey, run);
}
