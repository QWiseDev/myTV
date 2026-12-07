import { NextResponse } from 'next/server';

import { markRequestScoped } from '@/lib/request-scope';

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

function acquireImageProxySlot(): boolean {
  if (activeImageProxyRequests >= IMAGE_PROXY_MAX_CONCURRENT_REQUESTS) {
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

  if (!acquireImageProxySlot()) {
    return errorResponse({ error: 'Image proxy is busy' }, 503, {
      'Retry-After': '5',
    });
  }

  let shouldReleaseSlot = true;

  try {
    const imageResponse = await fetch(allowedImageUrl.toString(), {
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

    if (!imageResponse.body) {
      return errorResponse({ error: 'Image response has no body' }, 500);
    }

    // 创建响应头
    const headers = new Headers();
    if (contentType) {
      headers.set('Content-Type', contentType);
    }

    // 设置缓存头（可选）
    headers.set('Cache-Control', 'public, max-age=15720000, s-maxage=15720000'); // 缓存半年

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
