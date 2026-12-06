/** @jest-environment node */

import type { NextRequest } from 'next/server';

const mockGetConfig = jest.fn();

jest.mock('@/lib/config', () => ({
  getConfig: (...args: unknown[]) => mockGetConfig(...args),
}));

const primitives = jest.requireActual(
  'next/dist/compiled/@edge-runtime/primitives',
);

describe('GET /api/server-config', () => {
  let GET: typeof import('./route').GET;

  const baseConfig = {
    SiteConfig: {
      SiteName: '测试影视',
      DoubanProxyType: 'direct',
      DoubanProxy: '',
      DoubanImageProxyType: 'direct',
      DoubanImageProxy: '',
      DisableYellowFilter: false,
      FluidSearch: true,
    },
  };

  beforeAll(async () => {
    global.Headers = primitives.Headers;
    global.Request = primitives.Request;
    global.Response = primitives.Response;
    ({ GET } = await import('./route'));
  });

  beforeEach(() => {
    mockGetConfig.mockReset();
  });

  const makeRequest = () =>
    new Request('http://localhost/api/server-config') as unknown as NextRequest;

  it('GuestConfig 缺省或开启时返回 GuestEnabled=true 且禁止缓存', async () => {
    mockGetConfig.mockResolvedValueOnce(baseConfig);

    const res = await GET(makeRequest());
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.GuestEnabled).toBe(true);
    expect(data.AllowRegister).toBe(true);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('UserConfig.AllowRegister=false 时返回 AllowRegister=false', async () => {
    mockGetConfig.mockResolvedValueOnce({
      ...baseConfig,
      UserConfig: { AllowRegister: false, Users: [] },
    });

    const res = await GET(makeRequest());
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.AllowRegister).toBe(false);
  });

  it('GuestConfig.enabled=false 时返回 GuestEnabled=false', async () => {
    mockGetConfig.mockResolvedValueOnce({
      ...baseConfig,
      GuestConfig: { enabled: false, sources: [] },
    });

    const res = await GET(makeRequest());
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.GuestEnabled).toBe(false);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});

export {};
