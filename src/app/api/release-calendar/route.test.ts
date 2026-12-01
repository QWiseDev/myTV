/** @jest-environment node */

import { NextRequest } from 'next/server';

import type { ReleaseCalendarResult } from '@/lib/types';

import { GET, POST } from './route';

const mockRead = jest.fn();
const mockSave = jest.fn();
const mockClear = jest.fn();

jest.mock('@/lib/auth', () => ({
  requireUser: () => ({ authInfo: { username: 'viewer', timestamp: 1 } }),
}));
jest.mock('@/lib/user-access', () => ({
  ensureUserAccessOrResponse: () => ({}),
}));
jest.mock('@/lib/db', () => ({
  db: {
    getCache: (key: string) => mockRead(key),
    setCache: (...args: unknown[]) => mockSave(...args),
    deleteCache: (key: string) => mockClear(key),
  },
}));

function entry(title: string, date: string) {
  return `<dl class="twlist-block"><dt><img src="//images.example/loading.gif" data-original="//images.example/poster.jpg"></dt><dd>
    <div class="dd-d1"><a title="${title}">${title}</a></div>
    <div>导演：导演甲</div><div class="dd-d2">主演：<a>演员乙</a></div>
    <div>地区：<a>中国大陆</a></div><div>类型：<a>剧情</a>/<a>喜剧</a></div>
    <div>上映时间：${date}</div></dd></dl>`;
}

function request(query = '') {
  return new NextRequest(`http://localhost/api/release-calendar${query}`);
}

const fetchSource = jest.fn<Promise<Response>, [string]>();
const fetchMetadata = jest.fn<Promise<Response>, [string]>();
const originalFetch = global.fetch;

beforeEach(() => {
  mockRead.mockReset().mockResolvedValue(null);
  mockSave.mockReset().mockResolvedValue(true);
  mockClear.mockReset();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2030-12-31T16:05:00Z'));
  fetchSource
    .mockReset()
    .mockImplementation(
      async (url) =>
        new Response(
          url.includes('/dianying/')
            ? entry('昨日电影', '2030/12/31') + entry('新年电影', '2031/01/01')
            : entry('明日新剧', '2031/01/02'),
        ),
    );
  fetchMetadata.mockReset().mockImplementation(async () => Response.json({}));
  global.fetch = (url) =>
    String(url).startsWith('https://m.maoyan.com/')
      ? fetchMetadata(String(url))
      : fetchSource(String(url));
});

afterEach(() => {
  jest.restoreAllMocks();
  global.fetch = originalFetch;
});

test('旧日程缓存也会补上海报和剧情，排除同名旧片并保留本站档期', async () => {
  const item = {
    id: 'upcoming',
    type: 'movie',
    title: '蔓延',
    director: '胡馨允',
    actors: '未知',
    region: '大陆',
    genre: '科幻',
    releaseDate: '2031-01-02',
    cover: 'https://moviepic.manmankan.com/old.jpg',
  };
  mockRead.mockImplementation(async (key) =>
    key.endsWith('_data') ? { items: [item] } : String(Date.now()),
  );
  const poster = 'https://p0.pipi.cn/poster.jpg';
  fetchMetadata.mockImplementation(async (url) => {
    if (url.includes('/ajax/search?'))
      return Response.json({
        movies: {
          list: [
            {
              id: 1,
              nm: '蔓延',
              rt: '2009-01-17',
              dir: '另一位导演',
              movieTypeDesc: '电影',
            },
            {
              id: 2,
              nm: '蔓延',
              rt: '2030-12-01',
              dir: '胡馨允',
              movieTypeDesc: '电影',
              img: `${poster}?imageMogr2/quality/80`,
            },
          ],
        },
      });
    expect(new URL(url).searchParams.get('movieId')).toBe('2');
    return Response.json({
      detailMovie: { id: 2, dra: '<p>一段 &amp; 剧情。</p>' },
    });
  });
  const response = await GET(request());
  expect((await response.json()).items).toEqual([
    {
      ...item,
      cover: `${poster}?imageMogr2/thumbnail/320x480%3E/quality/80`,
      description: '一段 & 剧情。',
    },
  ]);
  expect(fetchSource).not.toHaveBeenCalled();
});

test('译名不同的剧集由片种、档期、导演和演员交叉确认，详情不可用时仍返回海报', async () => {
  const item = {
    id: 'tv',
    title: '信号第二季',
    type: 'tv',
    releaseDate: '2031-02-01',
    director: '安泰镇',
    actors: '金惠秀/李帝勋',
    genre: '悬疑',
    region: '韩国',
  };
  mockRead.mockImplementation(async (key) =>
    key.endsWith('_data') ? { items: [item] } : String(Date.now()),
  );
  const match = {
    id: 3,
    nm: '第二个信号',
    rt: item.releaseDate,
    dir: item.director,
    star: '李帝勋,金惠秀',
    movieTypeDesc: '电视剧',
    img: 'https://p0.pipi.cn/series.jpg',
  };
  fetchMetadata
    .mockResolvedValueOnce(
      Response.json({
        movies: {
          list: [
            { ...match, id: 4, nm: item.title, movieTypeDesc: '综艺' },
            { ...match, id: 5, star: '其他演员' },
            match,
          ],
        },
      }),
    )
    .mockRejectedValueOnce(new Error('timeout'));
  expect((await (await GET(request())).json()).items).toEqual([
    { ...item, cover: match.img },
  ]);
  expect(fetchMetadata.mock.calls[1][0]).toContain('movieId=3');
});

test('搜索超时、无匹配或多条可信匹配时保留来源字段，不请求猜测的详情', async () => {
  const item = {
    id: 'ambiguous',
    title: '同名',
    type: 'movie',
    releaseDate: '2031-02-01',
    director: '未知',
    actors: '未知',
    genre: '剧情',
    region: '大陆',
    cover: 'https://moviepic.manmankan.com/original.jpg',
  };
  const match = {
    id: 1,
    nm: item.title,
    rt: item.releaseDate,
    movieTypeDesc: '电影',
    img: 'https://p0.pipi.cn/one.jpg',
  };
  mockRead.mockImplementation(async (key) =>
    key.endsWith('_data') ? { items: [item] } : String(Date.now()),
  );
  fetchMetadata
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce(
      Response.json({ movies: { list: [{ ...match, rt: '1999' }] } }),
    )
    .mockResolvedValueOnce(
      Response.json({ movies: { list: [match, { ...match, id: 2 }] } }),
    );
  for (let i = 0; i < 3; i++)
    expect((await (await GET(request())).json()).items).toEqual([item]);
  expect(fetchMetadata).toHaveBeenCalledTimes(3);
});

test('并发的全量和分页查询共用一轮抓取，并用两部有效作品生成计数与缓存', async () => {
  const [full, page] = await Promise.all([
    GET(request()),
    GET(request('?limit=1')),
  ]);
  expect(
    fetchSource.mock.calls.map(([url]) => new URL(url).pathname).sort(),
  ).toEqual([
    '/dy2013/dianshiju/shijianbiao/',
    '/dy2013/dianying/shijianbiao/',
  ]);
  const result: ReleaseCalendarResult = await full.json();
  expect(result.items.map((item) => item.title)).toEqual([
    '新年电影',
    '明日新剧',
  ]);
  expect(result.items[0].cover).toBe('https://images.example/poster.jpg');
  expect(result.filters.genres).toContainEqual({
    value: '喜剧',
    label: '喜剧',
    count: 2,
  });
  expect(await page.json()).toMatchObject({
    items: [result.items[0]],
    total: 2,
    hasMore: true,
  });
  expect(mockSave).toHaveBeenCalledTimes(2);
  expect(mockSave).toHaveBeenCalledWith(
    'calendar:release_calendar_data',
    result,
    86400,
  );
});

test('跨北京午夜的缓存先去除过去条目，再应用筛选与分页并更新选项数量', async () => {
  const common = {
    type: 'movie',
    genre: '剧情',
    region: '中国大陆',
    director: '导演',
    actors: '演员',
  };
  const stored = {
    items: [
      { ...common, title: '昨日电影', releaseDate: '2030-12-31' },
      { ...common, title: '当前电影', releaseDate: '2031-01-01' },
      { ...common, title: '明日电影', releaseDate: '2031-01-02' },
    ],
    filters: {
      types: [{ value: 'movie', label: '电影', count: 3 }],
      regions: [],
      genres: [],
    },
  };
  mockRead
    .mockResolvedValueOnce(JSON.stringify(stored))
    .mockResolvedValueOnce(String(Date.now() - 600_000));
  const response = await GET(
    request('?region=中国大陆&genre=剧情&offset=1&limit=1'),
  );
  expect(await response.json()).toMatchObject({
    items: [{ title: '明日电影' }],
    total: 2,
    hasMore: false,
    filters: {
      types: expect.arrayContaining([
        { value: 'movie', label: '电影', count: 2 },
      ]),
    },
  });
  expect(fetchSource).not.toHaveBeenCalled();
});

test('来源条目按片种、档期和作品区分；重复行只计一次，限定日期包含当天', async () => {
  const show = (date: string, id: string) =>
    entry('同名作品', date).replace(
      '<a title=',
      `<a href="/${id}.shtml" title=`,
    );
  fetchSource.mockImplementation(
    async (url) =>
      new Response(
        url.includes('/dianying/')
          ? [
              show('2031/01/01', '1'),
              show('2031/01/01', '1'),
              show('2031/01/01', '2'),
              show('2031/01/02', '1'),
            ].join('')
          : show('2031/01/01', '1') + show('2031年01月', '3'),
      ),
  );
  const response = await GET(request('?dateFrom=2031-01-01&dateTo=2031-01-01'));
  const result: ReleaseCalendarResult = await response.json();
  expect(result.total).toBe(3);
  expect(new Set(result.items.map((item) => item.id)).size).toBe(3);
  expect(result.filters.types.map(({ count }) => count)).toEqual([3, 1]);
});

test('旧缓存分页和计数排除重复排期，并完整保留旧 ID 碰撞的不同作品', async () => {
  const original = {
    id: 'movie_2031-01-01_AB',
    type: 'movie',
    title: 'A·B',
    director: '甲',
    releaseDate: '2031-01-01',
    genre: '喜剧',
    region: '中国',
  };
  const collision = {
    ...original,
    title: 'AB',
    genre: '黑色喜剧/剧情',
    region: '中国香港',
  };
  const stored = {
    items: [
      original,
      { ...original, updatedAt: 123 },
      collision,
      { ...original, type: 'tv' },
      { ...original, director: '乙' },
      { ...original, releaseDate: '2031-01-02' },
    ],
  };
  mockRead.mockImplementation(async (key) =>
    key.endsWith('_data') ? stored : String(Date.now()),
  );
  const page: ReleaseCalendarResult = await (
    await GET(request('?offset=1&limit=1'))
  ).json();
  expect(page).toMatchObject({ total: 5, hasMore: true, items: [collision] });
  expect(page.filters.types.map(({ count }) => count)).toEqual([4, 1]);

  for (const [param, options] of [
    ['genre', page.filters.genres],
    ['region', page.filters.regions],
  ] as const) {
    for (const { value, count } of options) {
      const filtered = await GET(
        request(`?${param}=${encodeURIComponent(value)}`),
      );
      expect((await filtered.json()).total).toBe(count);
    }
  }
  expect(page.filters.genres).toContainEqual({
    value: '喜剧',
    label: '喜剧',
    count: 5,
  });
  expect(page.filters.regions).toContainEqual({
    value: '中国',
    label: '中国',
    count: 5,
  });
  expect(fetchSource).not.toHaveBeenCalled();
});

test('刷新时单一来源失败，保留完整缓存且不报告刷新成功', async () => {
  fetchSource.mockImplementation(async (url) =>
    url.includes('/dianying/')
      ? new Response(entry('电影', '2031/01/01'))
      : new Response(null, { status: 503 }),
  );
  const [refresh, post, movie, tv] = await Promise.all([
    GET(request('?refresh=true')),
    POST(request()),
    GET(request('?type=movie&refresh=true')),
    GET(request('?type=tv')),
  ]);
  for (const response of [refresh, post, tv]) {
    expect(response.status).toBe(502);
    expect((await response.json()).error).toContain('电视剧');
  }
  expect(movie.status).toBe(200);
  expect((await movie.json()).items).toMatchObject([{ title: '电影' }]);
  expect(mockClear).not.toHaveBeenCalled();
  expect(mockSave).not.toHaveBeenCalled();
});

test('上游返回不含上映条目的非日程页应报告不可用；可识别的过期排期可以返回空列表', async () => {
  fetchSource.mockImplementation(
    async () => new Response('<html>暂时维护</html>'),
  );
  expect((await GET(request())).status).toBe(502);
  expect(mockSave).not.toHaveBeenCalled();
  fetchSource.mockImplementation(
    async () => new Response(entry('往期作品', '2030/12/31')),
  );
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    items: [],
    total: 0,
    hasMore: false,
  });
});

test('存储拒绝更新时，读取仍返回新数据，POST 能辨别缓存写入失败', async () => {
  mockSave.mockRejectedValue(new Error('cache unavailable'));
  mockRead
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce(String(Date.now() - 86_400_000));
  const [read, write] = await Promise.all([GET(request()), POST(request())]);
  expect(read.status).toBe(200);
  expect((await read.json()).total).toBe(2);
  expect(write.status).toBe(503);
  expect(await write.json()).toMatchObject({
    success: false,
    cacheUpdated: false,
  });
  expect(mockClear).not.toHaveBeenCalled();
});

test.each([
  'limit=0',
  'limit=-1',
  'limit=1.5',
  'offset=1x',
  'dateFrom=2031-02-30',
  'dateFrom=2031-01-05&dateTo=2031-01-01',
])('非法查询 %s 在访问缓存或来源前返回 400', async (query) => {
  const response = await GET(request(`?${query}`));
  expect(response.status).toBe(400);
  expect(mockRead).not.toHaveBeenCalled();
  expect(fetchSource).not.toHaveBeenCalled();
});
