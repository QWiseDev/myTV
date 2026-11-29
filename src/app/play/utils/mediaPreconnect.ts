/**
 * 为即将起播的媒体流域名注入去重的 preconnect / dns-prefetch 提示，
 * 抢在 Artplayer 与 hls.js 初始化前并行完成 DNS + TCP + TLS 握手。
 */

const MAX_PRECONNECT_ORIGINS = 4;
const preconnectedOrigins: string[] = [];

export function preconnectMediaUrl(rawUrl: string | null | undefined): void {
  if (typeof document === 'undefined' || !rawUrl) return;
  const trimmed = rawUrl.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return;

  let origin: string;
  try {
    origin = new URL(trimmed).origin;
  } catch {
    return;
  }

  if (
    !origin ||
    (typeof window !== 'undefined' && origin === window.location.origin)
  ) {
    return;
  }

  if (preconnectedOrigins.includes(origin)) {
    return;
  }

  const head = document.head;
  if (!head) return;

  while (preconnectedOrigins.length >= MAX_PRECONNECT_ORIGINS) {
    const oldest = preconnectedOrigins.shift();
    if (oldest) {
      head
        .querySelectorAll(`link[data-play-preconnect="${oldest}"]`)
        .forEach((node) => node.remove());
    }
  }

  preconnectedOrigins.push(origin);

  const preconnectLink = document.createElement('link');
  preconnectLink.rel = 'preconnect';
  preconnectLink.href = origin;
  preconnectLink.crossOrigin = 'anonymous';
  preconnectLink.dataset.playPreconnect = origin;
  head.appendChild(preconnectLink);

  const dnsPrefetchLink = document.createElement('link');
  dnsPrefetchLink.rel = 'dns-prefetch';
  dnsPrefetchLink.href = origin;
  dnsPrefetchLink.dataset.playPreconnect = origin;
  head.appendChild(dnsPrefetchLink);
}

export function resetMediaPreconnects(): void {
  if (typeof document !== 'undefined' && document.head) {
    document.head
      .querySelectorAll('link[data-play-preconnect]')
      .forEach((node) => node.remove());
  }
  preconnectedOrigins.length = 0;
}
