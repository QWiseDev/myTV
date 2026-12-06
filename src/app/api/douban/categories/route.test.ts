/**
 * @jest-environment node
 */

const mockFetchDoubanData = jest.fn();
const mockGetCacheTime = jest.fn();
const mockDbGetCache = jest.fn();
const mockDbSetCache = jest.fn();

jest.mock('@/lib/user-access', () => ({
  requireActiveUser: jest.fn().mockResolvedValue({
    authInfo: { username: 'alice', timestamp: Date.now() },
    resolved: { role: 'user', config: {} },
  }),
}));

jest.mock('@/lib/config', () => ({
  getCacheTime: mockGetCacheTime,
}));

jest.mock('@/lib/db', () => ({
  db: {
    getCache: (...args: unknown[]) => mockDbGetCache(...args),
    setCache: (...args: unknown[]) => mockDbSetCache(...args),
  },
}));

jest.mock('@/lib/douban', () => ({
  fetchDoubanData: mockFetchDoubanData,
}));

const edgePrimitives = jest.requireActual(
  'next/dist/compiled/@edge-runtime/primitives',
) as {
  fetch: typeof fetch;
  Headers: typeof Headers;
  Request: typeof Request;
  Response: typeof Response;
};

describe('GET /api/douban/categories', () => {
  let GET: typeof import('./route').GET;

  beforeAll(async () => {
    global.fetch = edgePrimitives.fetch;
    global.Headers = edgePrimitives.Headers;
    global.Request = edgePrimitives.Request;
    global.Response = edgePrimitives.Response;
    ({ GET } = await import('./route'));
  });

  beforeEach(() => {
    mockFetchDoubanData.mockReset().mockResolvedValue({ items: [] });
    mockGetCacheTime.mockReset().mockResolvedValue(300);
    mockDbGetCache.mockReset().mockResolvedValue(null);
    mockDbSetCache.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('passes the incoming request signal to the Douban upstream', async () => {
    const request = new Request(
      'http://localhost/api/douban/categories?kind=movie&category=热门&type=全部',
    );

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(mockFetchDoubanData).toHaveBeenCalledWith(
      expect.stringContaining('/subject/recent_hot/movie'),
      request.signal,
    );
    expect(mockFetchDoubanData.mock.calls[0][0]).not.toContain(
      'include_short_drama=true',
    );
  });

  it('appends include_short_drama=true for tv recent_hot requests', async () => {
    const request = new Request(
      'http://localhost/api/douban/categories?kind=tv&category=tv&type=tv_short_drama',
    );

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(mockFetchDoubanData).toHaveBeenCalledWith(
      expect.stringContaining(
        '/subject/recent_hot/tv?start=0&limit=20&category=tv&type=tv_short_drama&include_short_drama=true',
      ),
      request.signal,
    );
  });
});

export {};
