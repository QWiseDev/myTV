/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextResponse } from 'next/server';

import { managed, permits } from '@/lib/deployment.server';
import { LIVE_MEDIA_CORS_HEADERS } from '@/lib/live-proxy';
import { authorizeMedia, mediaSource } from '@/lib/media-routes.server';
import { markRequestScoped } from '@/lib/request-scope';
import { resolveAndValidateRemoteUrl, safeFetch } from '@/lib/url-safety';

const SAFE_SEGMENT_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

function sanitizeSegmentContentType(raw: string | null): string {
  if (!raw) return 'video/mp2t';
  const base = raw.split(';')[0]?.trim().toLowerCase() ?? '';
  if (
    base.startsWith('video/') ||
    base.startsWith('audio/') ||
    base === 'application/octet-stream' ||
    SAFE_SEGMENT_IMAGE_TYPES.has(base)
  ) {
    return base;
  }
  return 'application/octet-stream';
}

export async function GET(request: Request) {
  await markRequestScoped();
  const activeUser = await authorizeMedia(request);
  if (activeUser.response) return activeUser.response;

  const { searchParams } = new URL(request.url);
  const url = searchParams.get('url');
  const source = searchParams.get('klmtv-source');

  if (!url) {
    return NextResponse.json({ error: 'Missing url' }, { status: 400 });
  }

  const vod = searchParams.get('kind') === 'vod';
  const liveSource = await mediaSource(
    source,
    vod,
    activeUser.username ?? null,
  );
  if (!liveSource) {
    return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  }
  const { ua } = liveSource;

  const targetUrl = url.trim();
  const stream = searchParams.get('stream') === '1';
  const mp4 = /\.mp4(?:$|[?#])/i.test(targetUrl);
  if (
    !(await permits(
      !vod && stream ? 'live' : mp4 || (vod && stream) ? 'mp4' : 'segment',
    )) ||
    (!vod && !(await permits('live')))
  )
    return NextResponse.json(
      { error: '此节点已关闭视频转发' },
      { status: 403 },
    );
  try {
    await resolveAndValidateRemoteUrl(targetUrl, { allowHttp: true });
  } catch (validationError) {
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

  const controller = new AbortController();
  // 超时仅覆盖建连与响应头阶段；分片 body 由客户端背压自然调节
  const timeoutId = setTimeout(() => controller.abort(), 30000);

  try {
    const range = request.headers.get('range');
    const response = await safeFetch(targetUrl, {
      signal: controller.signal,
      headers: {
        ...(range ? { Range: range } : {}),
        'User-Agent': ua,
        Accept: 'video/mp2t, video/*, */*',
        'Accept-Encoding': 'identity',
        'Cache-Control': 'no-cache',
      },
    });

    if (!response.ok) {
      return NextResponse.json(
        {
          error: `Failed to fetch segment: ${response.status} ${response.statusText}`,
        },
        { status: response.status >= 500 ? 500 : response.status },
      );
    }

    if (
      response.headers.get('content-type')?.startsWith('video/mp4') &&
      !(await permits('mp4'))
    ) {
      await response.body?.cancel();
      return NextResponse.json({ error: 'MP4 代理已关闭' }, { status: 403 });
    }
    const headers = new Headers(LIVE_MEDIA_CORS_HEADERS);

    // 限制为安全媒体/二进制类型并加沙箱头，防止同源 HTML/SVG XSS
    headers.set(
      'Content-Type',
      sanitizeSegmentContentType(response.headers.get('Content-Type')),
    );
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "sandbox; default-src 'none';");

    headers.set(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Content-Type, Accept-Ranges',
    );
    headers.set(
      'Cache-Control',
      managed() ? 'private, no-store' : 'public, max-age=300',
    ); // 5分钟缓存

    // 复制原始响应的重要头部
    const importantHeaders = [
      'Content-Length',
      'Content-Range',
      'Accept-Ranges',
      'Last-Modified',
      'ETag',
    ];
    importantHeaders.forEach((header) => {
      const value = response.headers.get(header);
      if (value) {
        headers.set(header, value);
      }
    });

    // Node fetch 的 body 本身就是 ReadableStream：直接透传，
    // 自带背压（客户端消费慢则上游读取慢），客户端断开时自动取消上游连接
    return new Response(response.body, { status: response.status, headers });
  } catch (error: any) {
    // 处理不同类型的错误
    if (error.name === 'AbortError') {
      return NextResponse.json(
        { error: 'Segment request timeout' },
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
      console.error('Segment proxy error:', error);
    }
    return NextResponse.json(
      {
        error: 'Failed to fetch segment',
        details:
          process.env.NODE_ENV === 'development' ? error.message : undefined,
      },
      { status: 500 },
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
