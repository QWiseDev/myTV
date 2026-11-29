/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

const mockResolveRequestUser = jest.fn();
const mockCheckGuestRateLimit = jest.fn();
const mockIsSourceAllowedForRequest = jest.fn();
const mockReadCachedSourceCategories = jest.fn();

jest.mock('@/lib/auth', () => ({
  resolveRequestUser: (...args: unknown[]) => mockResolveRequestUser(...args),
}));

jest.mock('@/lib/guest-source', () => ({
  checkGuestRateLimit: (...args: unknown[]) => mockCheckGuestRateLimit(...args),
  isSourceAllowedForRequest: (...args: unknown[]) =>
    mockIsSourceAllowedForRequest(...args),
  // 访客访问开关不参与本用例，守卫直接放行
  requireGuestAccessOrResponse: async () => null,
}));

jest.mock('@/lib/source-browser.server', () => ({
  readCachedSourceCategories: (...args: unknown[]) =>
    mockReadCachedSourceCategories(...args),
}));

describe('/api/source-browser/categories（分类纯缓存读）', () => {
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
    mockResolveRequestUser.mockReset().mockResolvedValue({ username: 'alice' });
    mockCheckGuestRateLimit.mockReset().mockReturnValue(null);
    mockIsSourceAllowedForRequest.mockReset().mockResolvedValue(SOURCE);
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
  });

  it('缓存未命中返回空数组并以 no-store 防止浏览器缓存空结果', async () => {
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
});
