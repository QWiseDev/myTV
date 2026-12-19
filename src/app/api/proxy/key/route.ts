/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextResponse } from 'next/server';

import { permits } from '@/lib/deployment.server';
import { LIVE_MEDIA_CORS_HEADERS } from '@/lib/live-proxy';
import { authorizeMedia, mediaSource } from '@/lib/media-routes.server';
import { markRequestScoped } from '@/lib/request-scope';
import {
  PayloadTooLargeError,
  readResponseBytesWithLimit,
  resolveAndValidateRemoteUrl,
  safeFetch,
} from '@/lib/url-safety';

// 强制动态渲染，避免在构建时预生成
// Key 缓存管理
const keyCache = new Map<
  string,
  { data: ArrayBuffer; timestamp: number; etag?: string }
>();
const KEY_CACHE_TTL = 300000; // 5分钟
const MAX_CACHE_SIZE = 200;
const MAX_KEY_BYTES = 64 * 1024; // 64KB，HLS 密钥通常仅 16 字节

// 性能统计
const keyStats = {
  requests: 0,
  errors: 0,
  cacheHits: 0,
  avgResponseTime: 0,
  totalBytes: 0,
};

// 清理过期缓存
function cleanupExpiredCache() {
  const now = Date.now();

  // 使用 Array.from() 来避免迭代器问题
  const cacheEntries = Array.from(keyCache.entries());
  for (const [key, value] of cacheEntries) {
    if (now - value.timestamp > KEY_CACHE_TTL) {
      keyCache.delete(key);
    }
  }

  // 如果缓存仍然过大，删除最老的条目
  if (keyCache.size > MAX_CACHE_SIZE) {
    const entries = Array.from(keyCache.entries()).sort(
      (a, b) => a[1].timestamp - b[1].timestamp,
    );
    const toDelete = entries.slice(0, entries.length - MAX_CACHE_SIZE);
    toDelete.forEach(([key]) => keyCache.delete(key));
  }
}

export async function GET(request: Request) {
  await markRequestScoped();
  const activeUser = await authorizeMedia(request);
  if (activeUser.response) return activeUser.response;

  if (!(await permits('m3u8')))
    return NextResponse.json({ error: '解析已关闭' }, { status: 403 });
  const startTime = Date.now();
  keyStats.requests++;

  const { searchParams } = new URL(request.url);
  const url = searchParams.get('url');
  const source = searchParams.get('klmtv-source');

  if (!url) {
    keyStats.errors++;
    return NextResponse.json({ error: 'Missing url' }, { status: 400 });
  }

  const vod = searchParams.get('kind') === 'vod';
  const liveSource = await mediaSource(
    source,
    vod,
    activeUser.username ?? null,
  );
  if (!liveSource) {
    keyStats.errors++;
    return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  }
  const { ua } = liveSource;

  const targetUrl = url.trim();
  try {
    await resolveAndValidateRemoteUrl(targetUrl, { allowHttp: true });
  } catch (validationError) {
    keyStats.errors++;
    return NextResponse.json(
      {
        error:
          validationError instanceof Error
            ? validationError.message
            : 'Invalid or restricted URL',
      },
      { status: 400 },
    );
  }
  const cacheKey = `${source}-${targetUrl}`;

  // 检查缓存
  const cached = keyCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < KEY_CACHE_TTL) {
    keyStats.cacheHits++;

    const responseTime = Date.now() - startTime;
    keyStats.avgResponseTime =
      (keyStats.avgResponseTime * (keyStats.requests - 1) + responseTime) /
      keyStats.requests;

    return new Response(cached.data, {
      headers: {
        'Content-Type': 'application/octet-stream',
        ...LIVE_MEDIA_CORS_HEADERS,
        'Cache-Control': 'private, no-store',
        'X-Cache': 'HIT',
        'Content-Length': cached.data.byteLength.toString(),
        ...(cached.etag && { ETag: cached.etag }),
      },
    });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000); // 10秒超时

  try {
    const response = await safeFetch(targetUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': ua,
        Accept: 'application/octet-stream, */*',
        'Cache-Control': 'no-cache',
        ...(cached?.etag && { 'If-None-Match': cached.etag }),
      },
    });

    clearTimeout(timeoutId);

    // 如果是 304 Not Modified，返回缓存的数据
    if (response.status === 304 && cached) {
      keyStats.cacheHits++;

      const responseTime = Date.now() - startTime;
      keyStats.avgResponseTime =
        (keyStats.avgResponseTime * (keyStats.requests - 1) + responseTime) /
        keyStats.requests;

      return new Response(cached.data, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, HEAD',
          'Cache-Control': 'private, no-store',
          'X-Cache': '304-HIT',
          'Content-Length': cached.data.byteLength.toString(),
        },
      });
    }

    if (!response.ok) {
      keyStats.errors++;
      return NextResponse.json(
        {
          error: `Failed to fetch key: ${response.status} ${response.statusText}`,
        },
        { status: response.status >= 500 ? 500 : response.status },
      );
    }

    let keyBytes: Uint8Array;
    try {
      keyBytes = await readResponseBytesWithLimit(response, MAX_KEY_BYTES);
    } catch (sizeErr) {
      if (sizeErr instanceof PayloadTooLargeError) {
        keyStats.errors++;
        return NextResponse.json(
          { error: 'Key payload too large' },
          { status: 413 },
        );
      }
      throw sizeErr;
    }
    if (![16, 24, 32].includes(keyBytes.byteLength))
      return NextResponse.json({ error: '无效密钥长度' }, { status: 415 });
    const keyData = keyBytes.buffer.slice(
      keyBytes.byteOffset,
      keyBytes.byteOffset + keyBytes.byteLength,
    ) as ArrayBuffer;
    const etag = response.headers.get('ETag');

    // 缓存 key 数据
    keyCache.set(cacheKey, {
      data: keyData,
      timestamp: Date.now(),
      etag: etag || undefined,
    });

    // 定期清理缓存
    if (keyCache.size > MAX_CACHE_SIZE || keyStats.requests % 50 === 0) {
      cleanupExpiredCache();
    }

    // 更新统计信息
    keyStats.totalBytes += keyData.byteLength;
    const responseTime = Date.now() - startTime;
    keyStats.avgResponseTime =
      (keyStats.avgResponseTime * (keyStats.requests - 1) + responseTime) /
      keyStats.requests;

    return new Response(keyData, {
      headers: {
        'Content-Type': 'application/octet-stream',
        ...LIVE_MEDIA_CORS_HEADERS,
        'Cache-Control': 'private, no-store',
        'X-Cache': 'MISS',
        'Content-Length': keyData.byteLength.toString(),
        ...(etag && { ETag: etag }),
      },
    });
  } catch (error: any) {
    keyStats.errors++;
    clearTimeout(timeoutId);

    // 处理不同类型的错误
    if (error.name === 'AbortError') {
      return NextResponse.json(
        { error: 'Key request timeout' },
        { status: 408 },
      );
    }

    if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED') {
      return NextResponse.json(
        { error: 'Network connection failed' },
        { status: 503 },
      );
    }

    if (process.env.NODE_ENV === 'development') {
      console.error('Key proxy error:', error);
    }
    return NextResponse.json(
      {
        error: 'Failed to fetch key',
        details:
          process.env.NODE_ENV === 'development' ? error.message : undefined,
      },
      { status: 500 },
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
