/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

const mockResolveActiveRequestUser = jest.fn();
const mockCheckGuestRateLimit = jest.fn();
const mockIsSourceAllowedForRequest = jest.fn();
const mockRequireGuestAccessOrResponse = jest.fn();
const mockReadCachedSourceCategories = jest.fn();

jest.mock('@/lib/guest-access.server', () => ({
  resolveActiveRequestUser: (...args: unknown[]) =>
    mockResolveActiveRequestUser(...args),
}));

jest.mock('@/lib/guest-source', () => ({
  checkGuestRateLimit: (...args: unknown[]) => mockCheckGuestRateLimit(...args),
  isSourceAllowedForRequest: (...args: unknown[]) =>
    mockIsSourceAllowedForRequest(...args),
  requireGuestAccessOrResponse: (...args: unknown[]) =>
    mockRequireGuestAccessOrResponse(...args),
}));

jest.mock('@/lib/source-browser.server', () => ({
  getBrowsableCategories: jest.fn().mockResolvedValue(new Map()),
  readCachedSourceCategories: (...args: unknown[]) =>
    mockReadCachedSourceCategories(...args),
}));

describe('/api/source-browser/categories（分类缓存与首次初始化）', () => {
  let GET: typeof import('./route').GET;

  const SOURCE = {
    key: 'cap',
    name: '测试源',
    api: 'https://cap.example/vod/',
  };

  beforeAll(async () => {
    ({ GET } = await import('./route'));
  });

  beforeEach(() => {
    mockResolveActiveRequestUser
      .mockReset()
      .mockResolvedValue({ username: 'alice' });
    mockCheckGuestRateLimit.mockReset().mockReturnValue(null);
    mockIsSourceAllowedForRequest.mockReset().mockResolvedValue(SOURCE);
    mockRequireGuestAccessOrResponse.mockReset().mockResolvedValue(null);
    mockReadCachedSourceCategories.mockReset();
  });

  function makeRequest(query: string): NextRequest {
    return new NextRequest(
      `http://localhost/api/source-browser/categories${query}`,
    );
  }

  it('返回缓存中的分类，且带按下次刷新时间派生的浏览器缓存头', async () => {
    mockReadCachedSourceCategories.mockResolvedValue({
      categories: [{ type_id: 1, type_name: '电影' }],
      freshUntil: Date.now() + 10 * 60 * 1000,
    });

    const res = await GET(makeRequest('?source=cap'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      categories: [{ type_id: 1, type_name: '电影' }],
    });
    expect(mockReadCachedSourceCategories).toHaveBeenCalledWith(SOURCE);
    const cacheControl = res.headers.get('cache-control') ?? '';
    expect(cacheControl).toMatch(/^private, max-age=(\d+)$/);
    // 下次刷新时间 - 1 分钟
    expect(Number(RegExp.$1)).toBeGreaterThan(0);
    expect(Number(RegExp.$1)).toBeLessThanOrEqual(10 * 60 - 60);
    expect(res.headers.get('vary')).toBe('Cookie');
  });

  it('首次初始化未完成返回空数组并以 no-store 防止浏览器缓存空结果', async () => {
    mockReadCachedSourceCategories.mockResolvedValue({
      categories: [],
      freshUntil: 0,
    });

    const res = await GET(makeRequest('?source=cap'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ categories: [] });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('缺少 source 参数返回 400', async () => {
    const res = await GET(makeRequest(''));

    expect(res.status).toBe(400);
  });

  it('无权限访问的源返回 403', async () => {
    mockIsSourceAllowedForRequest.mockResolvedValue(null);

    const res = await GET(makeRequest('?source=cap'));

    expect(res.status).toBe(403);
  });

  it('访客访问关闭时未登录请求返回 401 且不读分类缓存', async () => {
    mockResolveActiveRequestUser.mockResolvedValue(null);
    mockRequireGuestAccessOrResponse.mockResolvedValue(
      new Response(JSON.stringify({ error: '访客访问已关闭，请登录后使用' }), {
        status: 401,
      }),
    );

    const res = await GET(makeRequest('?source=cap'));

    expect(res.status).toBe(401);
    expect(mockReadCachedSourceCategories).not.toHaveBeenCalled();
  });
});
