/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextResponse } from 'next/server';

import { managed, permits } from '@/lib/deployment.server';
import { LIVE_MEDIA_CORS_HEADERS } from '@/lib/live-proxy';
import { authorizeMedia, mediaSource } from '@/lib/media-routes.server';
import { markRequestScoped } from '@/lib/request-scope';
import { resolveAndValidateRemoteUrl, safeFetch } from '@/lib/url-safety';

// 强制动态渲染，避免在构建时预生成
// 性能统计
const segmentStats = {
  requests: 0,
  errors: 0,
};

export async function GET(request: Request) {
  await markRequestScoped();
  const activeUser = await authorizeMedia(request);
  if (activeUser.response) return activeUser.response;

  segmentStats.requests++;

  const { searchParams } = new URL(request.url);
  const url = searchParams.get('url');
  const source = searchParams.get('klmtv-source');

  if (!url) {
    segmentStats.errors++;
    return NextResponse.json({ error: 'Missing url' }, { status: 400 });
  }

  const vod = searchParams.get('kind') === 'vod';
  const liveSource = await mediaSource(
    source,
    vod,
    activeUser.username ?? null,
  );
  if (!liveSource) {
    segmentStats.errors++;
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
    segmentStats.errors++;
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
      segmentStats.errors++;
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

    // 设置内容类型
    const originalContentType = response.headers.get('Content-Type');
    if (originalContentType) {
      headers.set('Content-Type', originalContentType);
    } else {
      headers.set('Content-Type', 'video/mp2t');
    }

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
    segmentStats.errors++;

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
