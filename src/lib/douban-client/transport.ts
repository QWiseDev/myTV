import {
  type DoubanDataProxyType,
  getBestDataProxySync,
  markDataProxyFailed,
} from '@/lib/douban-proxy-detector';
import { createPrefixedCache } from '@/lib/prefixed-cache';
import { withAbortableTimeout } from '@/lib/promise-timeout';

// 与 TMDB 客户端共用同一套双写缓存实现，仅命名空间不同
export const {
  getCacheKey: getDoubanCacheKey,
  getCache: getDoubanCache,
  setCache: setDoubanCache,
} = createPrefixedCache('douban', '豆瓣');

// 豆瓣数据缓存配置（秒）
export const DOUBAN_CACHE_EXPIRE = {
  details: 4 * 60 * 60, // 详情4小时（变化较少）
  lists: 2 * 60 * 60, // 列表2小时（更新频繁）
  categories: 2 * 60 * 60, // 分类2小时
  recommends: 2 * 60 * 60, // 推荐2小时
  comments: 2 * 60 * 60, // 短评2小时
};

// 空短评的负缓存时间（秒）：避免反复拉取刷屏，同时允许较快回填
export const DOUBAN_EMPTY_COMMENTS_EXPIRE = 10 * 60; // 10分钟

const VALID_DATA_PROXY_TYPES: ReadonlySet<string> = new Set([
  'cmliussss-cdn-ali',
  'cmliussss-cdn-tencent',
  'cors-proxy-zwei',
  'direct',
]);

const CORS_PROXY_ZWEI_URL = 'https://ciao-cors.is-an.org/';

/**
 * 带超时的 fetch 请求（非 2xx 时先取消响应体再抛错）
 */
export async function fetchJsonWithTimeout<T>(
  url: string,
  proxyUrl: string,
  signal?: AbortSignal,
): Promise<T> {
  const finalUrl = proxyUrl ? `${proxyUrl}${encodeURIComponent(url)}` : url;

  return withAbortableTimeout(
    async (requestSignal) => {
      const response = await fetch(finalUrl, {
        signal: requestSignal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
          Referer: 'https://movie.douban.com/',
          Accept: 'application/json, text/plain, */*',
        },
      });

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`HTTP error! Status: ${response.status}`);
      }

      return response.json() as Promise<T>;
    },
    10000,
    signal,
  );
}

function readLocalStorageString(key: string): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function readRuntimeConfigString(key: string): string {
  if (typeof window === 'undefined') return '';
  const runtimeConfig = (
    window as Window & { RUNTIME_CONFIG?: Record<string, string> }
  ).RUNTIME_CONFIG;
  return runtimeConfig?.[key] || '';
}

export function getDoubanProxyConfig(): {
  proxyType: DoubanDataProxyType | 'custom';
  proxyUrl: string;
} {
  const localType = readLocalStorageString('doubanDataSource');
  if (localType === 'custom') {
    return {
      proxyType: 'custom',
      proxyUrl:
        readLocalStorageString('doubanProxyUrl') ||
        readRuntimeConfigString('DOUBAN_PROXY'),
    };
  }
  if (VALID_DATA_PROXY_TYPES.has(localType)) {
    return { proxyType: localType as DoubanDataProxyType, proxyUrl: '' };
  }

  const runtimeType = readRuntimeConfigString('DOUBAN_PROXY_TYPE');
  if (runtimeType === 'custom') {
    return {
      proxyType: 'custom',
      proxyUrl:
        readLocalStorageString('doubanProxyUrl') ||
        readRuntimeConfigString('DOUBAN_PROXY'),
    };
  }
  if (
    runtimeType &&
    runtimeType !== 'direct' &&
    VALID_DATA_PROXY_TYPES.has(runtimeType)
  ) {
    return { proxyType: runtimeType as DoubanDataProxyType, proxyUrl: '' };
  }

  return { proxyType: getBestDataProxySync(), proxyUrl: '' };
}

/**
 * 统一执行「按当前代理配置拉取 + 第三方代理失败自动回退服务端接口」流程。
 */
export async function fetchWithDoubanProxyFallback<T>(
  fetchViaProxy: (
    proxyUrl: string,
    useTencentCDN: boolean,
    useAliCDN: boolean,
  ) => Promise<T>,
  fetchViaServer: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const { proxyType, proxyUrl } = getDoubanProxyConfig();

  try {
    switch (proxyType) {
      case 'cmliussss-cdn-ali':
        return await fetchViaProxy('', false, true);
      case 'cmliussss-cdn-tencent':
        return await fetchViaProxy('', true, false);
      case 'cors-proxy-zwei':
        return await fetchViaProxy(CORS_PROXY_ZWEI_URL, false, false);
      case 'custom':
        return proxyUrl
          ? await fetchViaProxy(proxyUrl, false, false)
          : await fetchViaServer();
      case 'direct':
      default:
        return await fetchViaServer();
    }
  } catch (error) {
    if (signal?.aborted || proxyType === 'direct') {
      throw error;
    }

    if (proxyType !== 'custom') {
      markDataProxyFailed(proxyType);
    }
    return await fetchViaServer();
  }
}
