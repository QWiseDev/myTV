import { mediaFallback } from './media-fallback';

describe('mediaFallback', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('skips re-yielding the exact same failed URL from /api/detail?refresh=1 and advances to proxy routes', async () => {
    const failedUrl = 'https://vip.example/ep1.m3u8';
    const proxyRoute = '/api/proxy/m3u8?via=self&url=encoded';
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ episodes: [failedUrl] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ routes: [proxyRoute] }),
      }) as unknown as typeof fetch;

    const controller = new AbortController();
    const yielded: string[] = [];
    for await (const route of mediaFallback(
      {
        url: failedUrl,
        source: 'dyttzyapi.com',
        id: '858680',
        episode: 0,
        vod: true,
      },
      controller.signal,
    )) {
      yielded.push(route);
    }

    expect(yielded).toEqual([proxyRoute]);
  });
});
