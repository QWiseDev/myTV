const mockGetCache = jest.fn();
const mockSetCache = jest.fn();
const mockDeleteCache = jest.fn();
const mockFetchDouban = jest.fn();

jest.mock('@/lib/db', () => ({
  db: {
    // jest.mock 工厂会被提升到 const 声明前，必须惰性转发避免 TDZ
    getCache: (...args: unknown[]) => mockGetCache(...args),
    setCache: (...args: unknown[]) => mockSetCache(...args),
    deleteCache: (...args: unknown[]) => mockDeleteCache(...args),
  },
}));
jest.mock('@/lib/douban-anti-crawler', () => ({
  fetchDoubanWithVerification: (...args: unknown[]) => mockFetchDouban(...args),
}));

import {
  getDoubanTrailerUrl,
  invalidateDoubanTrailerUrl,
} from './douban-trailer.server';

const TRAILER_MP4 = 'https://vt3.doubanio.com/demo/signed/trailer.mp4';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status });
}

beforeEach(() => {
  mockGetCache.mockReset();
  mockSetCache.mockReset();
  mockDeleteCache.mockReset();
  mockFetchDouban.mockReset();
});

it('缓存命中时直接返回且不打上游', async () => {
  mockGetCache.mockResolvedValue(TRAILER_MP4);

  await expect(getDoubanTrailerUrl(1001)).resolves.toBe(TRAILER_MP4);
  expect(mockFetchDouban).not.toHaveBeenCalled();
});

it('「确认无预告片」哨兵缓存返回 null 且不打上游', async () => {
  mockGetCache.mockResolvedValue('');

  await expect(getDoubanTrailerUrl(1002)).resolves.toBeNull();
  expect(mockFetchDouban).not.toHaveBeenCalled();
});

it('电影端点抓取成功后落缓存', async () => {
  mockGetCache.mockResolvedValue(null);
  mockFetchDouban.mockResolvedValue(
    jsonResponse({ trailers: [{ video_url: TRAILER_MP4 }] }),
  );

  await expect(getDoubanTrailerUrl(1003)).resolves.toBe(TRAILER_MP4);
  expect(mockFetchDouban).toHaveBeenCalledTimes(1);
  expect(mockFetchDouban).toHaveBeenCalledWith(
    expect.stringContaining('/movie/1003'),
    expect.objectContaining({ headers: expect.any(Object) }),
  );
  expect(mockSetCache).toHaveBeenCalledWith(
    'srv:douban-trailer_url:1003',
    TRAILER_MP4,
    expect.any(Number),
  );
});

it('电影端点 3xx 时回退剧集端点', async () => {
  mockGetCache.mockResolvedValue(null);
  mockFetchDouban
    .mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://movie.douban.com/tv/1004/' },
      }),
    )
    .mockResolvedValueOnce(
      jsonResponse({ trailers: [{ video_url: TRAILER_MP4 }] }),
    );

  await expect(getDoubanTrailerUrl(1004)).resolves.toBe(TRAILER_MP4);
  expect(mockFetchDouban).toHaveBeenNthCalledWith(
    1,
    expect.stringContaining('/movie/1004'),
    expect.anything(),
  );
  expect(mockFetchDouban).toHaveBeenNthCalledWith(
    2,
    expect.stringContaining('/tv/1004'),
    expect.anything(),
  );
});

it('上游确认无预告片时写入 miss 缓存', async () => {
  mockGetCache.mockResolvedValue(null);
  mockFetchDouban.mockResolvedValue(jsonResponse({ trailers: [] }));

  await expect(getDoubanTrailerUrl(1005)).resolves.toBeNull();
  expect(mockSetCache).toHaveBeenCalledWith(
    'srv:douban-trailer_url:1005',
    '',
    expect.any(Number),
  );
});

it('双端点均 404 视为确定性无预告片并落 miss 缓存', async () => {
  mockGetCache.mockResolvedValue(null);
  mockFetchDouban.mockResolvedValue(new Response('not found', { status: 404 }));

  await expect(getDoubanTrailerUrl(1008)).resolves.toBeNull();
  expect(mockFetchDouban).toHaveBeenCalledTimes(2);
  expect(mockSetCache).toHaveBeenCalledWith(
    'srv:douban-trailer_url:1008',
    '',
    expect.any(Number),
  );
});

it('上游异常不落缓存以便下次重试', async () => {
  mockGetCache.mockResolvedValue(null);
  mockFetchDouban.mockRejectedValue(new Error('boom'));

  await expect(getDoubanTrailerUrl(1006)).resolves.toBeNull();
  expect(mockSetCache).not.toHaveBeenCalled();
});

it('invalidateDoubanTrailerUrl 清除对应缓存键', async () => {
  await invalidateDoubanTrailerUrl(1007);
  expect(mockDeleteCache).toHaveBeenCalledWith('srv:douban-trailer_url:1007');
});

export {};
