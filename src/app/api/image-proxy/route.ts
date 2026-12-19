import { NextResponse } from 'next/server';

import { managed, policy } from '@/lib/deployment.server';
import { imageCache } from '@/lib/image-cache.server';
import { markRequestScoped } from '@/lib/request-scope';
import {
  PayloadTooLargeError,
  readResponseBytesWithLimit,
} from '@/lib/url-safety';

// 强制动态渲染，避免在构建时预生成
const IMAGE_PROXY_FETCH_TIMEOUT_MS = 5000;
// 生产源站并发能力有限，代理图不宜占满连接；首页新番等会集中命中此接口
const IMAGE_PROXY_MAX_CONCURRENT_REQUESTS = 6;

let activeImageProxyRequests = 0;

function parseAllowedImageUrl(imageUrl: string): URL | null {
  try {
    const parsedUrl = new URL(imageUrl);
    const isAllowedProtocol =
      parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:';
    const isAllowedHost =
      parsedUrl.hostname === 'lain.bgm.tv' ||
      /^img\d*\.doubanio\.com$/.test(parsedUrl.hostname);

    return isAllowedProtocol && isAllowedHost ? parsedUrl : null;
  } catch {
    return null;
  }
}

function acquireImageProxySlot(
  limit = IMAGE_PROXY_MAX_CONCURRENT_REQUESTS,
): boolean {
  if (activeImageProxyRequests >= limit) {
    return false;
  }

  activeImageProxyRequests += 1;
  return true;
}

function releaseImageProxySlot() {
  activeImageProxyRequests = Math.max(0, activeImageProxyRequests - 1);
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  );
}

// 错误响应一律禁缓存：本路由已进 Cloudflare 边缘缓存范围（Cache Rules），
// 不带 no-store 的话 404/5xx 会被边缘负缓存几分钟，上游恢复后客户端仍拿到旧错误
function errorResponse(
  body: Record<string, string>,
  status: number,
  extraHeaders: Record<string, string> = {},
) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

function createReleasingBody(
  body: ReadableStream<Uint8Array>,
  release: () => void,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let released = false;
  let total = 0;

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

        total += value.byteLength;
        if (total > 5 * 1024 * 1024) {
          releaseOnce();
          await reader.cancel();
          controller.error(new Error('图片超过大小上限'));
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

// OrionTV 兼容接口
export async function GET(request: Request) {
  await markRequestScoped();
  const { searchParams } = new URL(request.url);
  const imageUrl = searchParams.get('url');

  if (!imageUrl) {
    return errorResponse({ error: 'Missing image URL' }, 400);
  }

  const allowedImageUrl = parseAllowedImageUrl(imageUrl);
  if (!allowedImageUrl) {
    return errorResponse({ error: 'Unsupported image URL' }, 403);
  }

  const node = managed() ? await policy().catch(() => null) : undefined;
  if (node === null || (node && !node.allow.image))
    return errorResponse({ error: '图片代理已关闭' }, 403);
  const cached = node && imageCache.get(allowedImageUrl.href);
  if (node && cached) {
    const remaining =
      node.ttl.image - Math.floor((Date.now() - cached.timestamp) / 1000);
    if (remaining > 0)
      return new Response(cached.data, {
        headers: {
          'Content-Type': cached.contentType,
          'Cache-Control': 'private, max-age=' + Math.min(remaining, 20),
          'X-Content-Type-Options': 'nosniff',
        },
      });
  }
  if (!acquireImageProxySlot(node?.concurrency)) {
    return errorResponse({ error: 'Image proxy is busy' }, 503, {
      'Retry-After': '5',
    });
  }

  let shouldReleaseSlot = true;

  try {
    const imageResponse = await fetch(allowedImageUrl.toString(), {
      redirect: 'error',
      headers: {
        Referer: 'https://movie.douban.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(IMAGE_PROXY_FETCH_TIMEOUT_MS),
    });

    if (!imageResponse.ok) {
      return errorResponse(
        { error: imageResponse.statusText },
        imageResponse.status,
      );
    }

    const contentType = imageResponse.headers.get('content-type');

    if (
      !/^image\/(jpeg|png|webp|avif|gif)(;|$)/i.test(contentType ?? '') ||
      Number(imageResponse.headers.get('content-length')) > 5 * 1024 * 1024
    ) {
      await imageResponse.body?.cancel();
      return errorResponse({ error: 'Invalid image response' }, 415);
    }
    if (!imageResponse.body) {
      return errorResponse({ error: 'Image response has no body' }, 500);
    }

    // 创建响应头
    const headers = new Headers();
    if (contentType) {
      headers.set('Content-Type', contentType);
    }

    // 设置缓存头（可选）
    headers.set(
      'Cache-Control',
      node
        ? 'private, max-age=' + Math.min(node.ttl.image, 20)
        : 'public, max-age=604800',
    );
    headers.set('X-Content-Type-Options', 'nosniff');

    if (node?.ttl.image && contentType) {
      const bytes = await readResponseBytesWithLimit(
        imageResponse,
        5 * 1024 * 1024,
      );
      const data = bytes.slice().buffer;
      imageCache.set(allowedImageUrl.href, {
        data,
        contentType,
        timestamp: Date.now(),
      });
      return new Response(data, { headers });
    }
    // 直接返回图片流，并在响应流结束或取消时释放并发槽。
    const responseBody = createReleasingBody(
      imageResponse.body,
      releaseImageProxySlot,
    );
    shouldReleaseSlot = false;
    return new Response(responseBody, {
      status: 200,
      headers,
    });
  } catch (error) {
    if (error instanceof PayloadTooLargeError)
      return errorResponse({ error: '图片超过大小上限' }, 413);
    if (isTimeoutError(error)) {
      return errorResponse({ error: 'Image fetch timeout' }, 504);
    }

    return errorResponse({ error: 'Error fetching image' }, 500);
  } finally {
    if (shouldReleaseSlot) {
      releaseImageProxySlot();
    }
  }
}
