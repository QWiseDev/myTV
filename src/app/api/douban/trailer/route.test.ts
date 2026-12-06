/** @jest-environment node */

const mockGetDoubanTrailerUrl = jest.fn();

jest.mock('@/lib/user-access', () => ({
  requireActiveUser: jest.fn().mockResolvedValue({
    authInfo: { username: 'alice', timestamp: Date.now() },
    resolved: { role: 'user', config: {} },
  }),
}));

jest.mock('@/lib/douban-trailer.server', () => ({
  getDoubanTrailerUrl: (...args: unknown[]) => mockGetDoubanTrailerUrl(...args),
  invalidateDoubanTrailerUrl: jest.fn(),
}));

const primitives = jest.requireActual(
  'next/dist/compiled/@edge-runtime/primitives',
);
let GET: typeof import('./route').GET;

beforeAll(async () => {
  global.Request = primitives.Request;
  global.Response = primitives.Response;
  global.Headers = primitives.Headers;
  ({ GET } = await import('./route'));
});
beforeEach(() => mockGetDoubanTrailerUrl.mockReset());

it.each(['', 'id=abc', 'id=-1', 'id=1.5'])('拒绝非法参数 %s', async (query) => {
  const response = await GET(
    new Request(`http://localhost/api/douban/trailer?${query}`),
  );
  expect(response.status).toBe(400);
  expect(mockGetDoubanTrailerUrl).not.toHaveBeenCalled();
});

it('有预告片时返回代理播放路径', async () => {
  mockGetDoubanTrailerUrl.mockResolvedValue('https://vt3.doubanio.com/a.mp4');

  const response = await GET(
    new Request('http://localhost/api/douban/trailer?id=35267208'),
  );
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload).toEqual({
    videoUrl: '/api/douban/trailer/video?id=35267208',
  });
});

it('确认无预告片时返回 null', async () => {
  mockGetDoubanTrailerUrl.mockResolvedValue(null);

  const response = await GET(
    new Request('http://localhost/api/douban/trailer?id=1002'),
  );
  expect(await response.json()).toEqual({ videoUrl: null });
});

it('查询异常时降级返回 null 不抛 500', async () => {
  mockGetDoubanTrailerUrl.mockRejectedValue(new Error('boom'));

  const response = await GET(
    new Request('http://localhost/api/douban/trailer?id=1003'),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ videoUrl: null });
});

export {};
