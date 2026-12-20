export interface MediaRequest {
  url: string;
  source: string;
  id: string;
  episode: number;
  vod: boolean;
}
// 每次切源或换集创建新迭代器。仅在实际播放失败后解析后续线路。
export async function* mediaFallback(
  request: MediaRequest,
  signal: AbortSignal,
) {
  const { source, id, vod, episode } = request;
  if (signal.aborted) return;
  let url = request.url;
  try {
    const path = vod
      ? '/api/detail?' + new URLSearchParams({ source, id, refresh: '1' })
      : '/api/live/channels?' +
        new URLSearchParams({ source, id, refresh: '1' });
    const response = await fetch(path, {
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    if (response.ok) {
      const data = await response.json();
      const refreshed = vod
        ? data.episodes?.[episode]
        : data.data?.find((channel: { id: string }) => channel.id === id)?.url;
      if (signal.aborted) return;
      if (
        typeof refreshed === 'string' &&
        /^https?:\/\//i.test(refreshed) &&
        refreshed !== request.url
      ) {
        url = refreshed;
        yield url;
      }
    } else if (response.status === 403 || response.status === 401) return;
  } catch {
    if (signal.aborted) return;
  }
  if (signal.aborted) return;
  const hls = vod
    ? /\.m3u8(?:$|[?#])/i.test(url)
    : !/\.(?:mp4|flv|ts)(?:$|[?#])/i.test(url);
  const response = await fetch('/api/proxy/routes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, url, vod, hls, id, episode }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  });
  if (!response.ok) return;
  const { routes } = await response.json();
  if (!Array.isArray(routes)) return;
  for (const target of new Set(routes)) {
    if (signal.aborted) return;
    if (typeof target === 'string' && target !== url) yield target;
  }
}
