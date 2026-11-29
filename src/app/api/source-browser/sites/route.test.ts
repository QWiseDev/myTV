/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

const mockResolveRequestUser = jest.fn();
const mockGetAdultApiSites = jest.fn();
const mockGetAvailableApiSites = jest.fn();
const mockCheckGuestRateLimit = jest.fn();
const mockGetGuestSource = jest.fn();
const mockFetchSourceVideoList = jest.fn();
const mockProbeSourceCategories = jest.fn();

jest.mock('@/lib/auth', () => ({
  resolveRequestUser: (...args: unknown[]) => mockResolveRequestUser(...args),
}));

jest.mock('@/lib/config', () => ({
  getAdultApiSites: (...args: unknown[]) => mockGetAdultApiSites(...args),
  getAvailableApiSites: (...args: unknown[]) =>
    mockGetAvailableApiSites(...args),
}));

jest.mock('@/lib/guest-source', () => ({
  checkGuestRateLimit: (...args: unknown[]) => mockCheckGuestRateLimit(...args),
  getGuestSource: (...args: unknown[]) => mockGetGuestSource(...args),
}));

jest.mock('@/lib/source-browser.server', () => ({
  fetchSourceVideoList: (...args: unknown[]) =>
    mockFetchSourceVideoList(...args),
  probeSourceCategories: (...args: unknown[]) =>
    mockProbeSourceCategories(...args),
}));

const ADULT_SITE = {
  key: 'jp98.vip',
  name: '黄果',
  api: 'https://jp98.vip/api.php/provide/vod/',
};

const GUEST_SITE = {
  key: 'iqiyizyapi.com',
  name: '爱奇艺',
  api: 'https://iqiyizyapi.com/api.php/provide/vod/',
};

const AI_SHORT_DRAMA = [{ type_id: 57, type_name: 'AI短剧' }];

describe('/api/source-browser/sites', () => {
  let GET: typeof import('./route').GET;

  beforeAll(async () => {
    ({ GET } = await import('./route'));
  });

  beforeEach(() => {
    mockResolveRequestUser.mockReset();
    mockGetAdultApiSites.mockReset();
    mockGetAvailableApiSites.mockReset();
    mockCheckGuestRateLimit.mockReset().mockReturnValue(null);
    mockGetGuestSource.mockReset();
    mockFetchSourceVideoList.mockReset();
    // 默认探测结果：所有源具备分类能力，缓存 10 分钟内新鲜
    mockProbeSourceCategories.mockReset().mockResolvedValue({
      categories: [{ type_id: 1, type_name: '电影' }],
      freshUntil: Date.now() + 10 * 60 * 1000,
    });
  });

  it('bundles categories and default AI短剧 page 1 for logged-in adult module', async () => {
    mockResolveRequestUser.mockResolvedValue({ username: 'alice' });
    mockGetAdultApiSites.mockResolvedValue([ADULT_SITE]);
    mockProbeSourceCategories.mockResolvedValue({
      categories: [
        { type_id: 20, type_name: '国产' },
        { type_id: 57, type_name: 'AI短剧' },
      ],
      freshUntil: Date.now() + 10 * 60 * 1000,
    });
    mockFetchSourceVideoList.mockResolvedValue({
      items: [{ id: '1', title: '测试短剧', poster: '', year: '2026' }],
      meta: { page: 1, pagecount: 2, total: 20, limit: 20 },
    });

    const req = new NextRequest(
      'http://localhost/api/source-browser/sites?group=adult&includeCategories=1&includeList=1',
    );
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetAdultApiSites).toHaveBeenCalledWith('alice');
    // 首个源的探测结果直接复用给 initialCategories
    expect(mockProbeSourceCategories).toHaveBeenCalledWith(ADULT_SITE);
    expect(mockFetchSourceVideoList).toHaveBeenCalledWith(ADULT_SITE, '57', 1);
    expect(body).toEqual({
      sources: [ADULT_SITE],
      initialCategories: [
        { type_id: 20, type_name: '国产' },
        { type_id: 57, type_name: 'AI短剧' },
      ],
      initialCategory: 57,
      initialList: {
        items: [{ id: '1', title: '测试短剧', poster: '', year: '2026' }],
        meta: { page: 1, pagecount: 2, total: 20, limit: 20 },
      },
    });
    // 浏览器缓存头：按最早下次刷新时间 - 1 分钟派生
    const cacheControl = res.headers.get('cache-control') ?? '';
    expect(cacheControl).toMatch(/^private, max-age=(\d+)$/);
    expect(Number(RegExp.$1)).toBeGreaterThan(0);
  });

  it('still returns sources and categories if initialList prefetch fails', async () => {
    mockResolveRequestUser.mockResolvedValue({ username: 'alice' });
    mockGetAdultApiSites.mockResolvedValue([ADULT_SITE]);
    mockProbeSourceCategories.mockResolvedValue({
      categories: AI_SHORT_DRAMA,
      freshUntil: Date.now() + 10 * 60 * 1000,
    });
    mockFetchSourceVideoList.mockRejectedValue(new Error('upstream timeout'));

    const req = new NextRequest(
      'http://localhost/api/source-browser/sites?group=adult&includeCategories=1&includeList=1',
    );
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      sources: [ADULT_SITE],
      initialCategories: AI_SHORT_DRAMA,
      initialCategory: 57,
    });
  });

  it('restricts guests to guest source even when group=adult is passed', async () => {
    mockResolveRequestUser.mockResolvedValue(null);
    mockGetGuestSource.mockResolvedValue(GUEST_SITE);
    mockProbeSourceCategories.mockResolvedValue({
      categories: [{ type_id: 1, type_name: '电影' }],
      freshUntil: Date.now() + 10 * 60 * 1000,
    });

    const req = new NextRequest(
      'http://localhost/api/source-browser/sites?group=adult&includeCategories=1',
    );
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetAdultApiSites).not.toHaveBeenCalled();
    expect(body.sources).toEqual([GUEST_SITE]);
    expect(body.initialCategories).toEqual([{ type_id: 1, type_name: '电影' }]);
    expect(body.initialCategory).toBe(1);
    expect(res.headers.get('cache-control')).toMatch(/^public, max-age=\d+$/);
  });

  it('includeCategories=1 时过滤探测为无分类的源', async () => {
    mockResolveRequestUser.mockResolvedValue({ username: 'alice' });
    mockGetAvailableApiSites.mockResolvedValue([ADULT_SITE, GUEST_SITE]);
    // 黄果源具备分类能力；爱奇艺源探测为空（无分类查询能力）
    mockProbeSourceCategories.mockImplementation(
      async (site: { key: string }) =>
        site.key === 'jp98.vip'
          ? { categories: AI_SHORT_DRAMA, freshUntil: Date.now() + 600_000 }
          : { categories: [], freshUntil: Date.now() + 600_000 },
    );

    const req = new NextRequest(
      'http://localhost/api/source-browser/sites?includeCategories=1&includeList=1',
    );
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.sources).toEqual([ADULT_SITE]);
    // 首个源的探测结果直接复用，无分类源不参与首源预取
    expect(mockFetchSourceVideoList).toHaveBeenCalledWith(ADULT_SITE, '57', 1);
    expect(body.initialCategories).toEqual(AI_SHORT_DRAMA);
    expect(body.initialCategory).toBe(57);
  });

  it('探测未决（null）的源按无能力过滤，不阻塞响应', async () => {
    mockResolveRequestUser.mockResolvedValue({ username: 'alice' });
    mockGetAvailableApiSites.mockResolvedValue([ADULT_SITE, GUEST_SITE]);
    mockProbeSourceCategories.mockResolvedValue(null);

    const req = new NextRequest(
      'http://localhost/api/source-browser/sites?includeCategories=1',
    );
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.sources).toEqual([]);
    expect(body.initialCategories).toBeUndefined();
    // 无可用源时无缓存窗口，浏览器不缓存空结果
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

export {};
