/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

const mockResolveActiveRequestUser = jest.fn();
const mockGetAdultApiSites = jest.fn();
const mockGetAvailableApiSites = jest.fn();
const mockCheckGuestRateLimit = jest.fn();
const mockGetGuestSource = jest.fn();
const mockRequireGuestAccessOrResponse = jest.fn();
const mockFetchSourceVideoList = jest.fn();
const mockGetBrowsableCategories = jest.fn();
const mockGetGuestHomeAggregatedRows = jest.fn();

jest.mock('@/lib/guest-access.server', () => ({
  resolveActiveRequestUser: (...args: unknown[]) =>
    mockResolveActiveRequestUser(...args),
}));

jest.mock('@/lib/config', () => ({
  getAdultApiSites: (...args: unknown[]) => mockGetAdultApiSites(...args),
  getAvailableApiSites: (...args: unknown[]) =>
    mockGetAvailableApiSites(...args),
}));

jest.mock('@/lib/guest-source', () => ({
  checkGuestRateLimit: (...args: unknown[]) => mockCheckGuestRateLimit(...args),
  getGuestSources: (...args: unknown[]) => mockGetGuestSource(...args),
  requireGuestAccessOrResponse: (...args: unknown[]) =>
    mockRequireGuestAccessOrResponse(...args),
}));

jest.mock('@/lib/guest-home.server', () => ({
  getGuestHomeAggregatedRows: (...args: unknown[]) =>
    mockGetGuestHomeAggregatedRows(...args),
}));

jest.mock('@/lib/source-browser.server', () => ({
  fetchSourceVideoList: (...args: unknown[]) =>
    mockFetchSourceVideoList(...args),
  getBrowsableCategories: (...args: unknown[]) =>
    mockGetBrowsableCategories(...args),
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
    mockResolveActiveRequestUser.mockReset();
    mockGetAdultApiSites.mockReset();
    mockGetAvailableApiSites.mockReset();
    mockCheckGuestRateLimit.mockReset().mockReturnValue(null);
    mockGetGuestSource.mockReset();
    mockRequireGuestAccessOrResponse.mockReset().mockResolvedValue(null);
    mockGetGuestHomeAggregatedRows.mockReset().mockResolvedValue({
      rows: [],
      freshUntil: 0,
    });
    mockFetchSourceVideoList.mockReset();
    // 默认定时任务缓存：两个测试源均具备有效分类，缓存 60 分钟内新鲜
    mockGetBrowsableCategories.mockReset().mockResolvedValue(
      new Map([
        [
          ADULT_SITE.key,
          {
            categories: [{ type_id: 1, type_name: '电影' }],
            freshUntil: Date.now() + 60 * 60 * 1000,
            consecutiveFailures: 0,
            skipProbeUntil: 0,
          },
        ],
        [
          GUEST_SITE.key,
          {
            categories: [{ type_id: 1, type_name: '电影' }],
            freshUntil: Date.now() + 60 * 60 * 1000,
            consecutiveFailures: 0,
            skipProbeUntil: 0,
          },
        ],
      ]),
    );
  });

  it('bundles categories and default AI短剧 page 1 for logged-in adult module', async () => {
    mockResolveActiveRequestUser.mockResolvedValue({ username: 'alice' });
    mockGetAdultApiSites.mockResolvedValue([ADULT_SITE]);
    mockGetBrowsableCategories.mockResolvedValue(
      new Map([
        [
          ADULT_SITE.key,
          {
            categories: [
              { type_id: 20, type_name: '国产' },
              { type_id: 57, type_name: 'AI短剧' },
            ],
            freshUntil: Date.now() + 60 * 60 * 1000,
            consecutiveFailures: 0,
            skipProbeUntil: 0,
          },
        ],
      ]),
    );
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
    // 单次批量读取定时任务分类缓存
    expect(mockGetBrowsableCategories).toHaveBeenCalledTimes(1);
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
    mockResolveActiveRequestUser.mockResolvedValue({ username: 'alice' });
    mockGetAdultApiSites.mockResolvedValue([ADULT_SITE]);
    mockGetBrowsableCategories.mockResolvedValue(
      new Map([
        [
          ADULT_SITE.key,
          {
            categories: AI_SHORT_DRAMA,
            freshUntil: Date.now() + 60 * 60 * 1000,
            consecutiveFailures: 0,
            skipProbeUntil: 0,
          },
        ],
      ]),
    );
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
    mockResolveActiveRequestUser.mockResolvedValue(null);
    mockGetGuestSource.mockResolvedValue([GUEST_SITE]);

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
    expect(res.headers.get('cache-control')).toMatch(/^private, max-age=\d+$/);
    expect(res.headers.get('vary')).toBe('Cookie');
  });

  it('returns 401 when guest access is disabled for unauthenticated requests', async () => {
    mockResolveActiveRequestUser.mockResolvedValue(null);
    mockRequireGuestAccessOrResponse.mockResolvedValue(
      new Response(JSON.stringify({ error: '访客访问已关闭，请登录后使用' }), {
        status: 401,
      }),
    );

    const req = new NextRequest(
      'http://localhost/api/source-browser/sites?includeCategories=1',
    );
    const res = await GET(req);

    expect(res.status).toBe(401);
    expect(mockGetGuestSource).not.toHaveBeenCalled();
    expect(mockGetBrowsableCategories).not.toHaveBeenCalled();
  });

  it('includeCategories=1 时过滤缓存中无分类的源（且仅 1 次批量读缓存）', async () => {
    mockResolveActiveRequestUser.mockResolvedValue({ username: 'alice' });
    mockGetAvailableApiSites.mockResolvedValue([ADULT_SITE, GUEST_SITE]);
    mockGetBrowsableCategories.mockResolvedValue(
      new Map([
        [
          'jp98.vip',
          {
            categories: AI_SHORT_DRAMA,
            freshUntil: Date.now() + 3600_000,
            consecutiveFailures: 0,
            skipProbeUntil: 0,
          },
        ],
        [
          'iqiyizyapi.com',
          {
            categories: [],
            freshUntil: Date.now() + 3600_000,
            consecutiveFailures: 1,
            skipProbeUntil: 0,
          },
        ],
      ]),
    );

    const req = new NextRequest(
      'http://localhost/api/source-browser/sites?includeCategories=1&includeList=1',
    );
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetBrowsableCategories).toHaveBeenCalledTimes(1);
    expect(body.sources).toEqual([ADULT_SITE]);
    expect(mockFetchSourceVideoList).toHaveBeenCalledWith(ADULT_SITE, '57', 1);
    expect(body.initialCategories).toEqual(AI_SHORT_DRAMA);
    expect(body.initialCategory).toBe(57);
  });

  it('补齐后仍无可用分类时返回空列表并下发 no-store', async () => {
    mockResolveActiveRequestUser.mockResolvedValue({ username: 'alice' });
    mockGetAvailableApiSites.mockResolvedValue([ADULT_SITE, GUEST_SITE]);
    mockGetBrowsableCategories.mockResolvedValue(new Map());

    const req = new NextRequest(
      'http://localhost/api/source-browser/sites?includeCategories=1',
    );
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetBrowsableCategories).toHaveBeenCalledWith([
      ADULT_SITE,
      GUEST_SITE,
    ]);
    expect(body.sources).toEqual([]);
    expect(body.initialCategories).toBeUndefined();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

export {};
