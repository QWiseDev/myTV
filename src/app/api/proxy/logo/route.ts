/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextResponse } from 'next/server';

import { getConfig } from '@/lib/config';
import { managed, policy } from '@/lib/deployment.server';
import { logoCache } from '@/lib/image-cache.server';
import { resolveLiveProxySource } from '@/lib/live-proxy';
import { markRequestScoped } from '@/lib/request-scope';
import {
  PayloadTooLargeError,
  readResponseBytesWithLimit,
  resolveAndValidateRemoteUrl,
  safeFetch,
} from '@/lib/url-safety';
import { requireActiveUser } from '@/lib/user-access';

// 强制动态渲染，避免在构建时预生成
let activeLogoRequests = 0;
const MAX_LOGO_BYTES = 5 * 1024 * 1024;

function applySvgSecurityHeaders(headers: Headers, contentType: string): void {
  if (contentType.toLowerCase().includes('svg')) {
    headers.set('Content-Security-Policy', "sandbox; default-src 'none';");
    headers.set('X-Content-Type-Options', 'nosniff');
  }
}

// 性能统计
const logoStats = {
  requests: 0,
  errors: 0,
  cacheHits: 0,
  avgResponseTime: 0,
  totalBytes: 0,
};

// 检测图片格式和大小
function validateImageResponse(
  contentType: string | null,
  contentLength: number,
): { isValid: boolean; reason?: string } {
  if (!contentType) {
    return { isValid: false, reason: '缺少图片类型' };
  }

  const validTypes = [
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/svg+xml',
    'image/x-icon',
    'image/vnd.microsoft.icon',
  ];
  const isValidType = validTypes.some(
    (type) => contentType.toLowerCase().split(';')[0].trim() === type,
  );

  if (!isValidType) {
    return { isValid: false, reason: `Invalid content type: ${contentType}` };
  }

  // 限制图片大小为 5MB
  if (contentLength > 5 * 1024 * 1024) {
    return {
      isValid: false,
      reason: `Image too large: ${contentLength} bytes`,
    };
  }

  return { isValid: true };
}

export async function GET(request: Request) {
  await markRequestScoped();
  const activeUser = await requireActiveUser(request);
  if (activeUser.response) return activeUser.response;

  const node = await policy().catch(() => null);
  if (!node?.allow.logo)
    return NextResponse.json({ error: '台标代理已关闭' }, { status: 403 });
  const ttl = node.ttl.logo;
  const cacheControl =
    'private, max-age=' + (managed() ? Math.min(ttl, 20) : ttl);
  const startTime = Date.now();
  logoStats.requests++;

  const { searchParams } = new URL(request.url);
  const imageUrl = searchParams.get('url');
  const source = searchParams.get('source'); // 注意这里是 'source' 不是 'klmtv-source'

  if (!imageUrl || !source) {
    logoStats.errors++;
    return NextResponse.json(
      { error: !imageUrl ? 'Missing image URL' : 'Missing source' },
      { status: 400 },
    );
  }

  const liveSource = resolveLiveProxySource(await getConfig(), source);
  if (!liveSource) {
    logoStats.errors++;
    return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  }
  const { ua } = liveSource;

  const targetUrl = imageUrl.trim();
  try {
    await resolveAndValidateRemoteUrl(targetUrl, { allowHttp: true });
  } catch (validationError) {
    logoStats.errors++;
    return NextResponse.json(
      {
        error:
          validationError instanceof Error
            ? validationError.message
            : 'Invalid or restricted image URL',
      },
      { status: 400 },
    );
  }

  const cacheKey = `${source}-${targetUrl}`;

  // 检查缓存
  const cached = logoCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < ttl * 1000) {
    logoStats.cacheHits++;

    const responseTime = Date.now() - startTime;
    logoStats.avgResponseTime =
      (logoStats.avgResponseTime * (logoStats.requests - 1) + responseTime) /
      logoStats.requests;

    const hitHeaders = new Headers({
      'Content-Type': cached.contentType,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': cacheControl,
      'X-Cache': 'HIT',
      'Content-Length': cached.data.byteLength.toString(),
      ...(cached.etag && { ETag: cached.etag }),
    });
    applySvgSecurityHeaders(hitHeaders, cached.contentType);

    return new Response(cached.data, {
      headers: hitHeaders,
    });
  }

  if (activeLogoRequests >= node.concurrency)
    return NextResponse.json({ error: '台标代理繁忙' }, { status: 503 });
  activeLogoRequests++;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000); // 15秒超时

  try {
    const imageResponse = await safeFetch(targetUrl, {
      cache: 'no-cache',
      signal: controller.signal,
      headers: {
        'User-Agent': ua,
        Accept:
          'image/webp,image/avif,image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.8',
        'Accept-Encoding': 'identity',
        'Cache-Control': 'no-cache',
        ...(cached?.etag && { 'If-None-Match': cached.etag }),
      },
    });

    clearTimeout(timeoutId);

    // 如果是 304 Not Modified，返回缓存的数据
    if (imageResponse.status === 304 && cached) {
      cached.timestamp = Date.now();
      logoStats.cacheHits++;

      const responseTime = Date.now() - startTime;
      logoStats.avgResponseTime =
        (logoStats.avgResponseTime * (logoStats.requests - 1) + responseTime) /
        logoStats.requests;

      const notModifiedHeaders = new Headers({
        'Content-Type': cached.contentType,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': cacheControl,
        'X-Cache': '304-HIT',
        'Content-Length': cached.data.byteLength.toString(),
      });
      applySvgSecurityHeaders(notModifiedHeaders, cached.contentType);

      return new Response(cached.data, {
        headers: notModifiedHeaders,
      });
    }

    if (!imageResponse.ok) {
      logoStats.errors++;
      return NextResponse.json(
        {
          error: `Failed to fetch image: ${imageResponse.status} ${imageResponse.statusText}`,
        },
        { status: imageResponse.status >= 500 ? 500 : imageResponse.status },
      );
    }

    const contentType = imageResponse.headers.get('content-type') || '';
    const contentLength = parseInt(
      imageResponse.headers.get('content-length') || '0',
      10,
    );
    const etag = imageResponse.headers.get('ETag');

    // 验证图片
    const validation = validateImageResponse(contentType, contentLength);
    if (!validation.isValid) {
      logoStats.errors++;
      return NextResponse.json({ error: validation.reason }, { status: 400 });
    }

    if (!imageResponse.body) {
      logoStats.errors++;
      return NextResponse.json(
        { error: 'Image response has no body' },
        { status: 500 },
      );
    }

    // 流式读取图片数据并实时限制最大字节，防止缺失 Content-Length 导致 OOM
    let imageBytes: Uint8Array;
    try {
      imageBytes = await readResponseBytesWithLimit(
        imageResponse,
        MAX_LOGO_BYTES,
      );
    } catch (sizeErr) {
      if (sizeErr instanceof PayloadTooLargeError) {
        logoStats.errors++;
        return NextResponse.json(
          { error: `Image too large (max ${MAX_LOGO_BYTES} bytes)` },
          { status: 413 },
        );
      }
      throw sizeErr;
    }
    const imageData = imageBytes.buffer.slice(
      imageBytes.byteOffset,
      imageBytes.byteOffset + imageBytes.byteLength,
    ) as ArrayBuffer;

    // 缓存图片数据（受条目数与 32MB 总内存上限双重约束）
    if (ttl)
      logoCache.set(cacheKey, {
        data: imageData,
        contentType,
        timestamp: Date.now(),
        etag: etag || undefined,
      });

    // 更新统计信息
    logoStats.totalBytes += imageData.byteLength;
    const responseTime = Date.now() - startTime;
    logoStats.avgResponseTime =
      (logoStats.avgResponseTime * (logoStats.requests - 1) + responseTime) /
      logoStats.requests;

    // 创建响应头
    const headers = new Headers();
    headers.set('Content-Type', contentType);
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS, HEAD');
    headers.set('Cache-Control', cacheControl); // 7天缓存
    headers.set('X-Cache', 'MISS');
    headers.set('Content-Length', imageData.byteLength.toString());
    headers.set('Vary', 'Accept-Encoding');
    applySvgSecurityHeaders(headers, contentType);

    if (etag) {
      headers.set('ETag', etag);
    } else {
      // 生成简单的 ETag
      const hash = Buffer.from(targetUrl).toString('base64').slice(0, 16);
      headers.set('ETag', `"${hash}"`);
    }

    return new Response(imageData, {
      status: 200,
      headers,
    });
  } catch (error: any) {
    logoStats.errors++;
    clearTimeout(timeoutId);

    // 处理不同类型的错误
    if (error.name === 'AbortError') {
      return NextResponse.json(
        { error: 'Image request timeout' },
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
      console.error('Logo proxy error:', error);
    }
    return NextResponse.json(
      {
        error: 'Error fetching image',
        details:
          process.env.NODE_ENV === 'development' ? error.message : undefined,
      },
      { status: 500 },
    );
  } finally {
    activeLogoRequests--;
    clearTimeout(timeoutId);
  }
}
