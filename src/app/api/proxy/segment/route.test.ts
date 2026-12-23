/** @jest-environment node */
import { safeFetch } from '@/lib/url-safety';

import { GET } from './route';

jest.mock('@/lib/user-access', () => ({
  requireActiveUser: jest.fn().mockResolvedValue({
    authInfo: { username: 'alice', timestamp: Date.now() },
    resolved: { role: 'user', config: { LiveConfig: [{ key: 'demo' }] } },
  }),
}));
jest.mock('@/lib/config', () => ({
  getConfig: async () => ({ LiveConfig: [{ key: 'demo' }] }),
}));
jest.mock('@/lib/url-safety', () => ({
  resolveAndValidateRemoteUrl: jest.fn(),
  safeFetch: jest.fn(),
}));

test.each([200, 206])('透传 Range 和源站实际响应 %i', async (status) => {
  const partial = status === 206;
  const content = partial ? 'bc' : 'abcd';
  jest.mocked(safeFetch).mockResolvedValueOnce(
    new Response(content, {
      status,
      headers: partial
        ? { 'Content-Range': 'bytes 1-2/4', 'Accept-Ranges': 'bytes' }
        : {},
    }),
  );
  const response = await GET(
    new Request(
      'https://app.example/api/proxy/segment?url=https://media.example/movie&klmtv-source=demo',
      { headers: { Range: 'bytes=1-2' } },
    ),
  );
  expect(safeFetch).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      headers: expect.objectContaining({
        Range: 'bytes=1-2',
        'User-Agent': 'AptvPlayer/1.4.10',
      }),
    }),
  );
  expect(response.status).toBe(status);
  expect(response.headers.get('Access-Control-Allow-Headers')).toContain(
    'Range',
  );
  expect(response.headers.get('Cache-Control')).toBe('public, max-age=300');
  expect(response.headers.get('Content-Range')).toBe(
    partial ? 'bytes 1-2/4' : null,
  );
  expect(response.headers.get('Accept-Ranges')).toBe(partial ? 'bytes' : null);
  expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(response.headers.get('Content-Security-Policy')).toContain('sandbox');
  expect(await response.text()).toBe(content);
});

test.each(['text/html; charset=utf-8', 'image/svg+xml', 'text/javascript'])(
  '降级非媒体 Content-Type (%s) 为 application/octet-stream 防止同源 XSS',
  async (unsafeType) => {
    jest.mocked(safeFetch).mockResolvedValueOnce(
      new Response('<script>alert(1)</script>', {
        status: 200,
        headers: { 'Content-Type': unsafeType },
      }),
    );
    const response = await GET(
      new Request(
        'https://app.example/api/proxy/segment?url=https://media.example/evil&klmtv-source=demo',
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe(
      'application/octet-stream',
    );
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "sandbox; default-src 'none';",
    );
  },
);
