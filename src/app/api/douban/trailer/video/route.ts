import { NextResponse } from 'next/server';

import { managed, permits } from '@/lib/deployment.server';
import {
  getDoubanTrailerUrl,
  invalidateDoubanTrailerUrl,
} from '@/lib/douban-trailer.server';
import { markRequestScoped } from '@/lib/request-scope';
import { safeFetch } from '@/lib/url-safety';
import { requireActiveUser } from '@/lib/user-access';

// 强制动态渲染，避免在构建时预生成
/**
 * 豆瓣预告片流式代理：?id={doubanId}
 * 豆瓣 CDN 强校验 Referer（无 Referer 直连返回 418），必须服务端转发；
 * Range 透传保证 <video> 可以分段拉流与复用 HTTP 缓存。
 * 签名 URL 过期（上游 403/404）时清缓存重抓一次再重试。
 */
const VIDEO_PROXY_MAX_CONCURRENT_STREAMS = 4;

const VIDEO_PROXY_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  Referer: 'https://movie.douban.com/',
  Origin: 'https://movie.douban.com',
  // 视频/音轨无需压缩，避免上游回 gzip 化的字节流
  'Accept-Encoding': 'identity',
  Accept: 'video/webm,video/mp4,video/*;q=0.9,*/*;q=0.5',
};

let activeVideoStreams = 0;

function acquireVideoStreamSlot(): boolean {
  if (activeVideoStreams >= VIDEO_PROXY_MAX_CONCURRENT_STREAMS) {
    return false;
  }
  activeVideoStreams += 1;
  return true;
}

function releaseVideoStreamSlot() {
  activeVideoStreams = Math.max(0, activeVideoStreams - 1);
}

function parseDoubanId(request: Request): number | null {
  const rawId = new URL(request.url).searchParams.get('id');
  const doubanId = Number(rawId);
  if (!rawId || !Number.isInteger(doubanId) || doubanId <= 0) return null;
  return doubanId;
}

/**
 * 包装上游视频流：响应流结束或被客户端取消时才释放并发槽
 * （Response 惰性流会在 handler return 后继续跑，不能在 finally 里提前放槽）
 */
function createReleasingVideoBody(
  body: ReadableStream<Uint8Array>,
  release: () => void,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let released = false;

  const releaseOnce = () => {
    if (released) return;
    released = true;
    release();
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          releaseOnce();
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        releaseOnce();
        controller.error(error);
      }
    },
    async cancel(reason) {
      releaseOnce();
      await reader.cancel(reason);
    },
  });
}

function isAllowedDoubanVideoUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host.endsWith('.doubanio.com') || host.endsWith('.douban.com');
  } catch {
    return false;
  }
}

/** 拉一次上游；返回响应供调用方透传 */
async function fetchUpstreamVideo(
  videoUrl: string,
  rangeHeader: string | null,
  clientSignal: AbortSignal | null,
): Promise<Response> {
  if (!isAllowedDoubanVideoUrl(videoUrl)) {
    throw new Error('非法的预告片上游域名');
  }
  return safeFetch(videoUrl, {
    allowHttp: false,
    headers: rangeHeader
      ? { ...VIDEO_PROXY_HEADERS, Range: rangeHeader }
      : VIDEO_PROXY_HEADERS,
    // 客户端中断（切换帧位/关页）时终止上游拉流，避免白耗带宽
    signal: clientSignal ?? undefined,
  });
}

export async function GET(request: Request) {
  await markRequestScoped();
  const activeUser = await requireActiveUser(request);
  if (activeUser.response) return activeUser.response;

  const doubanId = parseDoubanId(request);
  if (!doubanId) {
    return NextResponse.json(
      { error: '缺少必要参数: id（豆瓣条目数字 ID）' },
      { status: 400 },
    );
  }

  if (!(await permits('mp4')))
    return NextResponse.json({ error: 'MP4 代理已关闭' }, { status: 403 });
  if (!acquireVideoStreamSlot()) {
    return NextResponse.json(
      { error: '视频代理并发已达上限' },
      { status: 429 },
    );
  }

  // 错误路径由 finally 释放；成功流式路径改由流结束/取消回调释放
  let shouldReleaseSlot = true;

  try {
    const rangeHeader = request.headers.get('range');
    let videoUrl = await getDoubanTrailerUrl(doubanId);

    // 首选缓存 URL；过期自愈：403/404/410 清缓存重抓一次再重试
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!videoUrl) {
        return NextResponse.json(
          { error: '未找到可用的预告片' },
          { status: 404 },
        );
      }

      const upstream = await fetchUpstreamVideo(
        videoUrl,
        rangeHeader,
        request.signal,
      );

      if (
        (upstream.status === 403 ||
          upstream.status === 404 ||
          upstream.status === 410) &&
        attempt === 0
      ) {
        await invalidateDoubanTrailerUrl(doubanId);
        videoUrl = await getDoubanTrailerUrl(doubanId);
        continue;
      }

      if (!upstream.ok && upstream.status !== 206) {
        return NextResponse.json(
          { error: '上游预告片拉取失败', status: upstream.status },
          { status: 502 },
        );
      }

      if (!upstream.body) {
        return NextResponse.json(
          { error: '上游预告片无响应体' },
          { status: 502 },
        );
      }

      const headers = new Headers();
      for (const name of [
        'content-type',
        'content-length',
        'content-range',
        'etag',
        'last-modified',
      ]) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      if (!headers.has('content-type')) {
        headers.set('content-type', 'video/mp4');
      }
      headers.set('accept-ranges', 'bytes');
      // URL 稳定（?id= 不随签名变化）且内容为同一支预告片，长缓存让帧位回切/
      // 页面刷新零回源；预告片被片方替换极罕见，stale-while-revalidate 兜底
      headers.set(
        'Cache-Control',
        managed()
          ? 'private, no-store'
          : 'public, max-age=86400, stale-while-revalidate=604800',
      );

      // 直接返回视频流，流结束/取消时释放并发槽
      const responseBody = createReleasingVideoBody(
        upstream.body,
        releaseVideoStreamSlot,
      );
      shouldReleaseSlot = false;
      return new Response(responseBody, {
        status: upstream.status,
        headers,
      });
    }

    // 循环内已 return；防御式兜底
    return NextResponse.json({ error: '预告片拉取失败' }, { status: 502 });
  } finally {
    if (shouldReleaseSlot) {
      releaseVideoStreamSlot();
    }
  }
}
