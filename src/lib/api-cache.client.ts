/**
 * 客户端 API 请求并发去重工具
 * 合并同一时刻对相同接口（如 /api/detail、/api/search）的重复请求，避免重复发包。
 */

import { dedupeInFlight } from './dedupe-in-flight';

const pendingRequests = new Map<string, Promise<unknown>>();

async function extractErrorMessage(response: Response): Promise<string | null> {
  try {
    const contentType = response.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
      const json = await response.json();
      return (json && (json.error || json.message || json.msg)) || null;
    }

    const text = await response.text();
    if (/just a moment/i.test(text) && /cloudflare|cdn-cgi/i.test(text)) {
      return '上游接口触发 Cloudflare 验证';
    }

    try {
      const json = JSON.parse(text);
      return (json && (json.error || json.message || json.msg)) || null;
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

function generateRequestKey(
  url: string,
  params?: Record<string, unknown>,
): string {
  const paramStr = params ? `:${JSON.stringify(params)}` : '';
  return `${url}${paramStr}`;
}

/**
 * 清空进行中的请求表（主要用于测试隔离）
 */
export function clearAllCache(): void {
  pendingRequests.clear();
}

/**
 * 带并发去重的 fetch wrapper
 */
export async function cachedFetch<T = unknown>(
  url: string,
  options?: RequestInit,
  params?: Record<string, unknown>,
): Promise<T> {
  const requestKey = generateRequestKey(url, params);
  return dedupeInFlight(pendingRequests, requestKey, async () => {
    const response = await fetch(url, options);
    if (!response.ok) {
      const message = await extractErrorMessage(response);
      throw new Error(
        message
          ? `HTTP error! status: ${response.status} - ${message}`
          : `HTTP error! status: ${response.status}`,
      );
    }

    return (await response.json()) as T;
  });
}

/**
 * 带并发去重的 GET 请求（便捷函数）
 */
export async function cachedGet<T = unknown>(
  url: string,
  params?: Record<string, string | number>,
): Promise<T> {
  const fullUrl =
    params && Object.keys(params).length > 0
      ? `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams(params as Record<string, string>).toString()}`
      : url;

  return cachedFetch<T>(fullUrl, undefined, params);
}
