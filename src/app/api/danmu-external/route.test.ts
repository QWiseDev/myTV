/**
 * @jest-environment node
 */

// GET 契约测试：钉住 danmu-external 路由现有的来源优先级与兜底行为。
// withAbortableTimeout 保持真实实现，超时分支通过让任务直接 reject TimeoutError 触发。

const mockGetConfig = jest.fn();
const mockFetchDoubanWithVerification = jest.fn();
const mockIsDoubanChallengePage = jest.fn();
const mockBypassDoubanPowChallenge = jest.fn();

export {};

jest.mock('@/lib/config', () => ({
  getConfig: mockGetConfig,
}));

jest.mock('@/lib/db', () => ({ db: {} }));

jest.mock('@/lib/douban-anti-crawler', () => ({
  fetchDoubanWithVerification: mockFetchDoubanWithVerification,
}));

jest.mock('@/lib/douban-challenge', () => ({
  isDoubanChallengePage: mockIsDoubanChallengePage,
  bypassDoubanPowChallenge: mockBypassDoubanPowChallenge,
}));

const fetchMock = jest.fn();

let GET: typeof import('./route').GET;
let NextRequest: typeof import('next/server').NextRequest;
let clearKlmSearchCache: typeof import('@/lib/danmu/klm').clearKlmSearchCache;

beforeAll(async () => {
  global.fetch = fetchMock as unknown as typeof fetch;
  ({ NextRequest } = await import('next/server'));
  ({ clearKlmSearchCache } = await import('@/lib/danmu/klm'));
  ({ GET } = await import('./route'));
});

beforeEach(() => {
  clearKlmSearchCache();
  fetchMock.mockReset();
  mockGetConfig.mockResolvedValue({
    DanmuConfig: { apiBaseUrl: 'https://danmu.example.com' },
  });
  mockFetchDoubanWithVerification.mockReset();
  mockIsDoubanChallengePage.mockReset();
  mockIsDoubanChallengePage.mockReturnValue(false);
  mockBypassDoubanPowChallenge.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

function jsonResponse(data: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 404,
    json: async () => data,
  } as unknown as Response;
}

function textResponse(text: string, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 404,
    text: async () => text,
  } as unknown as Response;
}

const DOUBAN_HTML =
  'play_link: "https%3A%2F%2Fv.qq.com%2Fx%2Fcover%2Fmzc00200xxx.html%3Fptag%3Ddouban"';

const XML_BODY =
  '<d p="5,1,16777215,16777215">你好世界</d><d p="8,1,16777215,16777215">晚安玛卡巴卡</d>';

describe('GET /api/danmu-external', () => {
  describe('加更版第9期', () => {
    const dates = [
      '1023',
      '1030',
      '1106',
      '1113',
      '1120',
      '1127',
      '1204',
      '1211',
      '1218',
    ];
    const bonuses = dates.map((date, index) => ({
      episodeId: 101 + index,
      episodeTitle: `【aiyifan】 2026${date}(加更版)`,
    }));

    async function loadBonus(
      episodes: typeof bonuses,
      episodeTitle = '加更版第9期',
    ) {
      fetchMock.mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/search/episodes'))
          return jsonResponse({
            success: true,
            animes: [
              {
                animeTitle: '后会友期(2026) from 360',
                episodes: [
                  { episodeId: 22, episodeTitle: '加更版 2026-10-22期' },
                  { episodeId: 23, episodeTitle: '第9期上' },
                ],
              },
              { animeTitle: '后会友期(2026) from aiyifan', episodes },
            ],
          });
        if (url.includes('/comment/'))
          return jsonResponse({ comments: [{ m: '弹幕', t: 1 }] });
        return jsonResponse({}, false);
      });
      const params = new URLSearchParams({
        title: '后会友期',
        year: '2026',
        douban_id: '37100984',
        episode: '50',
        variant_episode: '8',
        episode_title: episodeTitle,
      });
      const response = await GET(
        new NextRequest(`http://localhost/api/danmu-external?${params}`),
      );
      return response.json();
    }

    it('优先使用集名期号，同源同版式按播出日期去重排序', async () => {
      const result = await loadBonus([
        bonuses[0],
        { episodeId: 90, episodeTitle: '加更版 2026-10-23期' },
        { episodeId: 91, episodeTitle: '20261024(抢鲜版)' },
        ...bonuses.slice(1).reverse(),
      ]);
      expect(result.platforms[0]?.episodeId).toBe('109');
      expect(mockFetchDoubanWithVerification).not.toHaveBeenCalled();
    });

    it('上游标有期号时直接匹配，排除同版式第8期', async () => {
      const result = await loadBonus([
        ...bonuses,
        { episodeId: 8, episodeTitle: '加更版第8期' },
        { episodeId: 9, episodeTitle: '加更版第9期' },
      ]);
      expect(result.platforms[0]?.episodeId).toBe('9');
    });

    it('前两期为整期，第三期才拆分时按完整日期序列定位下段', async () => {
      const result = await loadBonus(
        [
          { episodeId: 31, episodeTitle: '沉浸版 2026-10-22期' },
          { episodeId: 32, episodeTitle: '沉浸版 2026-10-23期' },
          { episodeId: 33, episodeTitle: '沉浸版上：节目 2026-10-30期' },
          { episodeId: 34, episodeTitle: '沉浸版下：节目 2026-10-30期' },
        ],
        '沉浸版第3期下',
      );
      expect(result.platforms[0]?.episodeId).toBe('34');
    });

    it('缺少目标期时不回退到第一期、其他期或混排位置', async () => {
      const result = await loadBonus(bonuses.slice(0, 8));
      expect(result.total).toBe(0);
      expect(mockFetchDoubanWithVerification).not.toHaveBeenCalled();
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes('/comment/')),
      ).toBe(false);
    });
  });

  it.each(['第三集', '03', 'S01E03'])(
    '片源缺集时用集名 %s 匹配实际集号',
    async (episodeTitle) => {
      fetchMock.mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/search/episodes'))
          return jsonResponse({
            success: true,
            animes: [
              {
                animeTitle: '测试剧',
                episodes: [
                  { episodeId: 2, episodeTitle: '第2集' },
                  { episodeId: 3, episodeTitle: '03' },
                ],
              },
            ],
          });
        if (url.includes('/comment/'))
          return jsonResponse({ comments: [{ m: '测试弹幕', t: 1 }] });
        return jsonResponse({}, false);
      });
      const params = new URLSearchParams({
        title: '测试剧',
        episode: '2',
        episode_title: episodeTitle,
      });
      const response = await GET(
        new NextRequest(`http://localhost/api/danmu-external?${params}`),
      );
      expect((await response.json()).platforms[0]?.episodeId).toBe('3');
    },
  );

  it.each([
    ['48', '上', '10036'],
    ['49', '下', '10037'],
  ])('混排第 %s 项按第10期%s匹配弹幕', async (index, part, id) => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/search/episodes')) {
        return jsonResponse({
          success: true,
          animes: [
            {
              animeTitle: '后会友期 2026',
              episodes: [
                { episodeId: 1, episodeTitle: `第${index}期${part}` },
                { episodeId: 2, episodeTitle: `第10期${part}：加更` },
                {
                  episodeId: 10036,
                  episodeTitle: '【aiyifan】 20261217(第10期上)',
                },
                {
                  episodeId: 10037,
                  episodeTitle: '【imgo】 2026-12-17 第10期下：正片',
                },
              ],
            },
          ],
        });
      }
      if (url.includes('/comment/')) {
        return jsonResponse({ comments: [{ m: '正片弹幕', t: 1 }] });
      }
      return jsonResponse({}, false);
    });
    const params = new URLSearchParams({
      title: '后会友期',
      year: '2026',
      douban_id: '37100984',
      episode: index,
      variant_episode: index,
      episode_title: `第10期${part}`,
    });
    const response = await GET(
      new NextRequest(`http://localhost/api/danmu-external?${params}`),
    );
    const data = await response.json();
    expect(data.platforms[0]?.episodeId).toBe(id);
    expect(data.danmu[0].text).toBe('正片弹幕');
    expect(mockFetchDoubanWithVerification).not.toHaveBeenCalled();
  });

  it('分集检索超时后按期号和方向从番剧详情补全', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/search/episodes')) {
        throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      }
      if (url.includes('/search/anime'))
        return jsonResponse({
          success: true,
          animes: [{ animeId: 7, animeTitle: '后会友期' }],
        });
      if (url.includes('/bangumi/7'))
        return jsonResponse({
          bangumi: {
            episodes: [
              { episodeId: 1, episodeTitle: '第10期上' },
              { episodeId: 2, episodeTitle: '第10期下' },
            ],
          },
        });
      if (url.includes('/comment/'))
        return jsonResponse({ comments: [{ m: '备用弹幕', t: 1 }] });
      return jsonResponse({}, false);
    });
    const params = new URLSearchParams({
      title: '后会友期',
      episode: '49',
      episode_title: '第十期下',
    });
    const response = await GET(
      new NextRequest(`http://localhost/api/danmu-external?${params}`),
    );
    expect((await response.json()).platforms[0]?.episodeId).toBe('2');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/match'),
      expect.objectContaining({
        body: JSON.stringify({ fileName: '后会友期 - S01E10' }),
      }),
    );
  });

  it('上游只有整期和上段时，采集兜底精确选择正片下段', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/search/episodes'))
        return jsonResponse({
          success: true,
          animes: [
            {
              animeTitle: '测试综艺',
              episodes: [
                { episodeId: 1, episodeTitle: '第10期上' },
                { episodeId: 2, episodeTitle: '第10期' },
              ],
            },
          ],
        });
      if (url.includes('wd='))
        return jsonResponse({ list: [{ vod_name: '测试综艺', vod_id: 1 }] });
      if (url.includes('ac=detail'))
        return jsonResponse({
          list: [
            {
              vod_play_url:
                '第10期上$https://v.qq.com/1#第10期下：加更$https://v.qq.com/2#第10期下$https://v.qq.com/3',
            },
          ],
        });
      if (url.includes('/comment'))
        return jsonResponse({ comments: [{ m: '弹幕', t: 1 }] });
      return jsonResponse({}, false);
    });
    const params = new URLSearchParams({
      title: '测试综艺',
      douban_id: '123',
      episode: '49',
      episode_title: '第10期下',
    });
    const response = await GET(
      new NextRequest(`http://localhost/api/danmu-external?${params}`),
    );
    expect((await response.json()).platforms[0]?.url).toBe(
      'https://v.qq.com/3',
    );
    expect(mockFetchDoubanWithVerification).not.toHaveBeenCalled();
  });

  it('采集兜底也使用集名的明确集号', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('wd='))
        return jsonResponse({ list: [{ vod_name: '测试剧', vod_id: 1 }] });
      if (url.includes('ac=detail'))
        return jsonResponse({
          list: [
            {
              vod_play_url: '第2集$https://v.qq.com/2#第3集$https://v.qq.com/3',
            },
          ],
        });
      if (url.includes('/comment?url='))
        return jsonResponse({ comments: [{ m: '结果', t: 1 }] });
      return jsonResponse({}, false);
    });
    const params = new URLSearchParams({
      title: '测试剧',
      episode: '2',
      episode_title: '第3集',
    });
    const response = await GET(
      new NextRequest(`http://localhost/api/danmu-external?${params}`),
    );
    expect((await response.json()).platforms[0]?.url).toBe(
      'https://v.qq.com/3',
    );
  });

  it.each([
    ['第20261029期下', '第20261022期下'],
    ['第20261029期下', '10月22日 第4期下'],
    ['第20261029期下', '第20261029期上'],
    ['第20261029期加更', '第20261029期沉浸版'],
    ['第20261029期加更', '第20261029期正片'],
    ['第20261029期', '第20261029期加更'],
  ])('匹配 %s 时放弃明示冲突的 %s，继续采集兜底', async (target, candidate) => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/search/episodes'))
        return jsonResponse({
          success: true,
          animes: [
            {
              animeTitle: '测试综艺',
              episodes: [{ episodeId: 11, episodeTitle: candidate }],
            },
          ],
        });
      if (url.includes('wd='))
        return jsonResponse({ list: [{ vod_name: '测试综艺', vod_id: 1 }] });
      if (url.includes('ac=detail'))
        return jsonResponse({
          list: [{ vod_play_url: '第4期$https://v.qq.com/4' }],
        });
      if (url.includes('/comment'))
        return jsonResponse({ comments: [{ m: '结果', t: 1 }] });
      return jsonResponse({}, false);
    });
    const params = new URLSearchParams({
      title: '测试综艺',
      episode: '4',
      episode_title: target,
      year: '2026',
    });
    const response = await GET(
      new NextRequest(`http://localhost/api/danmu-external?${params}`),
    );
    expect((await response.json()).platforms[0]?.url).toBe(
      'https://v.qq.com/4',
    );
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/comment/11')),
    ).toBe(false);
  });

  it('上游省略日期、上下和版式时仍能按期号兜底', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/search/episodes'))
        return jsonResponse({
          success: true,
          animes: [
            {
              animeTitle: '测试综艺',
              episodes: [{ episodeId: 11, episodeTitle: '第2期' }],
            },
          ],
        });
      if (url.includes('/comment/11'))
        return jsonResponse({ comments: [{ m: '第2期弹幕', t: 1 }] });
      return jsonResponse({}, false);
    });
    const params = new URLSearchParams({
      title: '测试综艺',
      episode: '4',
      episode_title: '第20261029期沉浸版下',
      variant_episode: '2',
    });
    const response = await GET(
      new NextRequest(`http://localhost/api/danmu-external?${params}`),
    );
    expect((await response.json()).platforms[0]?.episodeId).toBe('11');
  });

  it.each([20_000, 5_000])(
    '自动弹幕按 %i 条采样时仍覆盖完整片长',
    async (limit) => {
      const comments = Array.from({ length: 52_000 }, (_, i) => ({
        t: 51999 - i,
        m: '弹幕',
      }));
      fetchMock.mockResolvedValue(jsonResponse({ comments }));
      const params = new URLSearchParams({
        title: '测试剧',
        video_url: 'https://v.qq.com/x/cover/a/b.html',
        segmentflag: 'true',
        limit: String(limit),
      });
      const response = await GET(
        new NextRequest(`http://localhost/api/danmu-external?${params}`),
      );
      const { danmu } = await response.json();
      expect(danmu).toHaveLength(limit);
      expect(danmu[0].time).toBe(0);
      expect(danmu[limit / 2].time).toBeCloseTo(26_000, -2);
      expect(danmu[limit - 1].time).toBe(51_999);
      // 上游可能直接用整集缓存回应分片查询。
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('video_url 命中平台时优先取 ArtPlayer JSON 并保留颜色和位置', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (
        url.includes('/api/v2/comment?url=') &&
        url.includes('format=artplayer.json')
      ) {
        return jsonResponse({
          danmuku: [
            { time: 10.5, mode: 1, color: '#ff6699', text: '测试弹幕' },
          ],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        'http://localhost/api/danmu-external?video_url=https://v.qq.com/x/cover/abc123.html&title=' +
          encodeURIComponent('测试剧'),
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [{ text: '测试弹幕', time: 10.5, color: '#FF6699', mode: 1 }],
      platforms: [
        {
          platform: 'logvar_url',
          url: 'https://v.qq.com/x/cover/abc123.html',
          count: 1,
        },
      ],
      total: 1,
    });
  });

  it('清单缺少片长时从整集 JSON 一次读取颜色和片长', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ comments: { segmentList: [] } }))
      .mockResolvedValueOnce(
        jsonResponse({
          videoDuration: 240,
          comments: [
            { p: '12,1,123456,[qiyi]', m: '新版十进制颜色' },
            { p: '14,4,25,16711935,0,0,uid,0', m: '旧版底部弹幕' },
          ],
        }),
      );
    const params = new URLSearchParams({
      title: '旧服务测试',
      video_url: 'https://www.iqiyi.com/v_old.html',
      segmentflag: 'true',
    });
    const response = await GET(
      new NextRequest('http://localhost/api/danmu-external?' + params),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      danmu: [
        { text: '新版十进制颜色', time: 12, color: '#01E240', mode: 0 },
        { text: '旧版底部弹幕', time: 14, color: '#FF00FF', mode: 2 },
      ],
      metadata: { videoDuration: 240 },
      total: 2,
    });
    expect(
      fetchMock.mock.calls.map(([input]) => {
        const params = new URL(String(input)).searchParams;
        return [
          params.get('format'),
          params.has('segmentflag'),
          params.get('duration'),
        ];
      }),
    ).toEqual([
      ['json', true, 'true'],
      ['json', false, 'true'],
    ]);
  });

  it('以匹配到的剧集 ID 加载前两段及指定后续段，区分分片失败和空分片', async () => {
    const segments = [120, 0, 60, 180].map((start) => ({
      type: 'qiyi',
      segment_start: start,
      segment_end: start + 60,
      url: 'https://segments.example/' + start,
      data: '上游分片参数',
    }));
    const requestedStarts: number[] = [];
    let shouldFail = true;
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith('/match'))
          return jsonResponse({
            success: true,
            isMatched: true,
            matches: [
              { episodeId: 95001, animeTitle: '分片剧', episodeTitle: '第1集' },
            ],
          });
        if (path.endsWith('/comment/95001'))
          return jsonResponse({
            videoDuration: 240,
            comments: { duration: 240, segmentList: segments },
          });
        if (path.endsWith('/segmentcomment')) {
          const segment = JSON.parse(String(init?.body));
          requestedStarts.push(segment.segment_start);
          expect(init?.method).toBe('POST');
          expect(segment).toEqual(
            segments.find(
              (part) => part.segment_start === segment.segment_start,
            ),
          );
          if (shouldFail && segment.segment_start === 120)
            return jsonResponse({ success: false });
          return jsonResponse({
            success: true,
            comments:
              segment.segment_start === 0
                ? [{ p: '2,1,16711680,[qiyi]', m: '首段弹幕' }]
                : [],
          });
        }
        return jsonResponse({}, false);
      },
    );
    const first = await GET(
      new NextRequest(
        'http://localhost/api/danmu-external?' +
          new URLSearchParams({
            title: '分片剧',
            episode: '1',
            segmentflag: 'true',
          }),
      ),
    );
    expect(first.status).toBe(200);
    const firstResult = await first.json();
    expect(firstResult).toMatchObject({
      danmu: [{ text: '首段弹幕', time: 2, color: '#FF0000', mode: 0 }],
      total: 1,
    });
    expect(firstResult.metadata).toEqual({
      episodeId: '95001',
      partial: true,
      videoDuration: 240,
      segments: [0, 60, 120, 180].map((start) => ({ start, end: start + 60 })),
      loadedSegments: [0, 60],
    });
    expect(requestedStarts).toEqual([0, 60]);

    const continuationUrl =
      'http://localhost/api/danmu-external?episode_id=95001&segment_start=120';
    const failed = await GET(new NextRequest(continuationUrl));
    expect(failed.status).toBe(502);
    shouldFail = false;
    const continuation = await GET(new NextRequest(continuationUrl));
    expect(continuation.status).toBe(200);
    await expect(continuation.json()).resolves.toMatchObject({
      danmu: [],
      total: 0,
      metadata: { episodeId: '95001', partial: true, loadedSegments: [120] },
    });
    expect(requestedStarts).toEqual([0, 60, 120, 120]);
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/match'),
      ),
    ).toHaveLength(1);
  });

  it('仅 title 时按文件名匹配 KLM 剧集', async () => {
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'POST' && url.includes('/api/v2/match')) {
          return jsonResponse({
            success: true,
            isMatched: true,
            matches: [
              {
                episodeId: 88,
                animeTitle: '测试剧 2024',
                episodeTitle: '第2集',
              },
            ],
          });
        }
        if (url.includes('/api/v2/comment/')) {
          return jsonResponse({
            success: true,
            comments: [{ p: '12,1,16777215,16777215', m: '剧集弹幕' }],
          });
        }
        return { ok: false } as Response;
      },
    );

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?title=${encodeURIComponent(
          '测试剧',
        )}&year=2024&episode=2`,
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [{ text: '剧集弹幕', time: 12, color: '#FFFFFF', mode: 0 }],
      platforms: [
        {
          platform: 'logvar_episode',
          episodeId: '88',
          title: '测试剧 2024',
          episodeTitle: '第2集',
          count: 1,
        },
      ],
      total: 1,
    });

    const matchCall = fetchMock.mock.calls.find(([calledUrl]) =>
      String(calledUrl).includes('/api/v2/match'),
    );
    expect(JSON.parse(String(matchCall?.[1]?.body))).toEqual({
      fileName: '测试剧 (2024) - S01E02',
    });
  });

  it('仅 title 且文件名匹配失败时回退到搜索接口', async () => {
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'POST' && url.includes('/api/v2/match')) {
          return jsonResponse({ success: true, isMatched: false });
        }
        if (url.includes('/api/v2/search/episodes')) {
          return jsonResponse({
            success: true,
            animes: [
              {
                animeTitle: '测试剧 2024 备选',
                episodes: [{ episodeId: '77', episodeTitle: '第二集' }],
              },
            ],
          });
        }
        if (url.includes('/api/v2/comment/')) {
          return jsonResponse({
            success: true,
            comments: [{ p: '30,1,16777215,16777215', m: '搜索命中弹幕' }],
          });
        }
        return { ok: false } as Response;
      },
    );

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?title=${encodeURIComponent(
          '测试剧',
        )}&year=2024&episode=2`,
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [{ text: '搜索命中弹幕', time: 30, color: '#FFFFFF', mode: 0 }],
      platforms: [
        {
          platform: 'logvar_episode',
          episodeId: '77',
          title: '测试剧 2024 备选',
          episodeTitle: '第二集',
          count: 1,
        },
      ],
      total: 1,
    });
  });

  it('douban_id 命中 PoW 挑战时过盾后提取平台链接并合并弹幕', async () => {
    // random 固定为 0：去除防封随机延时与 Referer 概率分支，加速真实定时器
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/1234567/',
      text: async () => DOUBAN_HTML,
    });
    mockIsDoubanChallengePage.mockReturnValue(true);
    mockBypassDoubanPowChallenge.mockResolvedValue({
      html: `${DOUBAN_HTML} https://www.bilibili.com/video/BV1abc123`,
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/comment?url=')) {
        return jsonResponse({ success: true, comments: [] });
      }
      if (url.includes('fc.lyz05.cn') || url.includes('danmu.smone.us')) {
        return textResponse(XML_BODY);
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest('http://localhost/api/danmu-external?douban_id=1234567'),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [
        { text: '你好世界', time: 5, color: '#FFFFFF', mode: 0 },
        { text: '晚安玛卡巴卡', time: 8, color: '#FFFFFF', mode: 0 },
      ],
      platforms: [
        {
          platform: 'tencent',
          url: 'https://v.qq.com/x/cover/mzc00200xxx.html',
          count: 2,
        },
        {
          platform: 'bilibili',
          url: 'https://www.bilibili.com/video/BV1abc123',
          count: 2,
        },
      ],
      total: 2,
    });
    expect(mockBypassDoubanPowChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        challengeUrl: 'https://movie.douban.com/subject/1234567/',
        timeoutMs: 8000,
      }),
    );
  });

  it('douban_id 请求超时时记录 10 秒超时日志并返回空兜底', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const timeoutError = new Error('Promise timed out after 10000ms');
    timeoutError.name = 'TimeoutError';
    mockFetchDoubanWithVerification.mockRejectedValue(timeoutError);

    const response = await GET(
      new NextRequest('http://localhost/api/danmu-external?douban_id=7654321'),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [],
      platforms: [],
      total: 0,
      message: '未找到"null"的视频平台链接，无法获取弹幕数据',
    });
    expect(consoleError).toHaveBeenCalledWith(
      '❌ 豆瓣请求超时 (10秒):',
      '7654321',
    );
  });

  it('豆瓣无结果时回退 caiji 接口并按集数选集', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/24680/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'POST' && url.includes('/api/v2/match')) {
          return { ok: false } as Response;
        }
        if (url.includes('caiji.cyou') && url.includes('wd=')) {
          return jsonResponse({
            list: [{ vod_id: 9, vod_name: '爱情公寓' }],
          });
        }
        if (url.includes('ac=detail&ids=9')) {
          return jsonResponse({
            list: [
              {
                vod_id: 9,
                vod_play_url:
                  '第1集$https://v.qq.com/x/cover/abc.htm#第2集$https://v.qq.com/x/cover/def.htm',
              },
            ],
          });
        }
        if (url.includes('/api/v2/comment?url=')) {
          return jsonResponse({
            success: true,
            comments: [{ p: '3.2,1,16777215,16777215', m: '弹幕A' }],
          });
        }
        return { ok: false } as Response;
      },
    );

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=24680&title=${encodeURIComponent(
          '爱情公寓',
        )}&episode=2`,
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [{ text: '弹幕A', time: 3.2, color: '#FFFFFF', mode: 0 }],
      platforms: [
        {
          platform: 'tencent_caiji',
          url: 'https://v.qq.com/x/cover/def.html',
          count: 1,
        },
      ],
      total: 1,
    });
  });

  it('豆瓣 mgtv play_link 按集数提取并命中 KLM 弹幕', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const mgtvHtml =
      'play_link: "https%3A%2F%2Fw.mgtv.com%2Fb%2F744227%2F22880001.html%3Fptag%3Ddouban" ' +
      'play_link: "https%3A%2F%2Fw.mgtv.com%2Fb%2F744227%2F22880002.html%3Fptag%3Ddouban"';
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/37100984/',
      text: async () => mgtvHtml,
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/comment?url=')) {
        return jsonResponse({
          success: true,
          comments: [{ p: '7.7,1,16777215,16777215', m: '芒果弹幕' }],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        'http://localhost/api/danmu-external?douban_id=37100984&episode=2',
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [{ text: '芒果弹幕', time: 7.7, color: '#FFFFFF', mode: 0 }],
      platforms: [
        {
          platform: 'mgtv',
          url: 'https://w.mgtv.com/b/744227/22880002.html',
          count: 1,
        },
      ],
      total: 1,
    });
  });

  it('豆瓣 m.mgtv.com 移动版链接转换为 PC 版', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const mgtvMobileHtml =
      'play_link: "https%3A%2F%2Fm.mgtv.com%2Fb%2F744227%2F22880003.html%3Fptag%3Ddouban"';
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/37100984/',
      text: async () => mgtvMobileHtml,
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/comment?url=')) {
        return jsonResponse({
          success: true,
          comments: [{ p: '4.4,1,16777215,16777215', m: '移动版转换弹幕' }],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest('http://localhost/api/danmu-external?douban_id=37100984'),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [{ text: '移动版转换弹幕', time: 4.4, color: '#FFFFFF', mode: 0 }],
      platforms: [
        {
          platform: 'mgtv',
          url: 'https://www.mgtv.com/b/744227/22880003.html',
          count: 1,
        },
      ],
      total: 1,
    });
  });

  it('豆瓣与 caiji 均无结果时回退 danmu_api 标题匹配', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/111/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'POST' && url.includes('/api/v2/match')) {
          return jsonResponse({
            success: true,
            isMatched: true,
            matches: [
              {
                episodeId: 9012,
                animeTitle: '后会友期 2026',
                episodeTitle: '第1集',
              },
            ],
          });
        }
        if (url.includes('/api/v2/comment/9012')) {
          return jsonResponse({
            success: true,
            comments: [{ p: '15.5,1,16777215,16777215', m: '标题匹配弹幕' }],
          });
        }
        return { ok: false } as Response;
      },
    );

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=111&title=${encodeURIComponent(
          '后会友期',
        )}&year=2026&episode=1`,
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [{ text: '标题匹配弹幕', time: 15.5, color: '#FFFFFF', mode: 0 }],
      platforms: [
        {
          platform: 'logvar_episode',
          episodeId: '9012',
          title: '后会友期 2026',
          episodeTitle: '第1集',
          count: 1,
        },
      ],
      total: 1,
    });
  });

  it('回退 danmu_api 搜索缺集时不错绑其他集弹幕', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/111/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'POST' && url.includes('/api/v2/match')) {
          return jsonResponse({ success: true, isMatched: false });
        }
        // danmu_api 收录了该剧但缺失第 1 集（如芒果SVIP抢先看集）
        if (url.includes('/api/v2/search/episodes')) {
          return jsonResponse({
            success: true,
            animes: [
              {
                animeTitle: '后会友期 2026',
                episodes: [{ episodeId: 'E2', episodeTitle: '第2集' }],
              },
            ],
          });
        }
        return { ok: false } as Response;
      },
    );

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=111&title=${encodeURIComponent(
          '后会友期',
        )}&year=2026&episode=1`,
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [],
      platforms: [],
      total: 0,
      message: '未找到"后会友期"的视频平台链接，无法获取弹幕数据',
    });
  });

  it('match 与 search/episodes 失败时经 search/anime + bangumi 命中综艺第N期', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/111/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'POST' && url.includes('/api/v2/match')) {
          return jsonResponse({ success: true, isMatched: false });
        }
        // search/episodes 接口不可用（自建 danmu_api 未实现或格式不符）
        if (url.includes('/api/v2/search/episodes')) {
          return { ok: false } as Response;
        }
        // search/anime 返回真实搜索结果：正片在前，衍生版在后
        if (url.includes('/api/v2/search/anime')) {
          return jsonResponse({
            success: true,
            animes: [
              {
                animeId: 295201,
                animeTitle: '后会友期(2026)【综艺】from 360',
              },
              {
                animeId: 295202,
                animeTitle: '后会友期 沉浸版(2026)【综艺】from 360',
              },
            ],
          });
        }
        // bangumi 集列表：综艺标题为「第N期」格式
        if (url.includes('/api/v2/bangumi/295201')) {
          return jsonResponse({
            bangumi: {
              episodes: [
                {
                  episodeId: 12714,
                  episodeTitle:
                    '【imgo】 第1期：再见朋友！出发前采 2026-10-22期',
                },
                {
                  episodeId: 12715,
                  episodeTitle: '【imgo】 第2期：朋友再见！尴尬 2026-10-22期',
                },
              ],
            },
          });
        }
        if (url.includes('/api/v2/bangumi/295202')) {
          return jsonResponse({
            bangumi: {
              episodes: [
                { episodeId: 12800, episodeTitle: '【imgo】 第1期：沉浸版' },
              ],
            },
          });
        }
        if (url.includes('/api/v2/comment/12714')) {
          return jsonResponse({
            success: true,
            comments: [{ p: '9.9,1,16777215,16777215', m: '第一期弹幕' }],
          });
        }
        return { ok: false } as Response;
      },
    );

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=111&title=${encodeURIComponent(
          '后会友期',
        )}&year=2026&episode=1`,
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [{ text: '第一期弹幕', time: 9.9, color: '#FFFFFF', mode: 0 }],
      platforms: [
        {
          platform: 'logvar_episode',
          episodeId: '12714',
          title: '后会友期(2026)【综艺】from 360',
          episodeTitle: '【imgo】 第1期：再见朋友！出发前采 2026-10-22期',
          count: 1,
        },
      ],
      total: 1,
    });
    // 正片（非衍生版）的 comment 被尝试，沉浸版未被消费
    const commentUrls = fetchMock.mock.calls
      .map(([calledUrl]) => String(calledUrl))
      .filter((url) => url.includes('/api/v2/comment/'));
    expect(commentUrls).toHaveLength(1);
    expect(commentUrls[0]).toContain('12714');
  });

  it('episode_title 为沉浸版时按版式命中沉浸版条目（日期与正片相同也不错绑）', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/111/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/match')) {
        return jsonResponse({ success: true, isMatched: false });
      }
      if (url.includes('/api/v2/search/episodes')) {
        return { ok: false } as Response;
      }
      if (url.includes('/api/v2/search/anime')) {
        return jsonResponse({
          success: true,
          animes: [
            { animeId: 295201, animeTitle: '后会友期(2026)【综艺】from 360' },
            {
              animeId: 295202,
              animeTitle: '后会友期 沉浸版(2026)【综艺】from 360',
            },
          ],
        });
      }
      if (url.includes('/api/v2/bangumi/295201')) {
        return jsonResponse({
          bangumi: {
            episodes: [
              { episodeId: 12714, episodeTitle: '第1期：正片 2026-10-22期' },
            ],
          },
        });
      }
      if (url.includes('/api/v2/bangumi/295202')) {
        return jsonResponse({
          bangumi: {
            episodes: [{ episodeId: 12800, episodeTitle: '第1期：沉浸版' }],
          },
        });
      }
      if (url.includes('/api/v2/comment/12800')) {
        return jsonResponse({
          success: true,
          comments: [{ p: '3.3,1,16777215,16777215', m: '沉浸版弹幕' }],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=111&title=${encodeURIComponent(
          '后会友期',
        )}&year=2026&episode=1&episode_title=${encodeURIComponent(
          '第20261022期沉浸版',
        )}&variant_episode=1`,
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.platforms[0].episodeId).toBe('12800');
    expect(data.danmu[0].text).toBe('沉浸版弹幕');
  });

  it('episode_title 带日期时在同序数候选中按日期裁决', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/111/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/match')) {
        return jsonResponse({ success: true, isMatched: false });
      }
      if (url.includes('/api/v2/search/episodes')) {
        return { ok: false } as Response;
      }
      if (url.includes('/api/v2/search/anime')) {
        return jsonResponse({
          success: true,
          animes: [
            { animeId: 295201, animeTitle: '后会友期(2026)【综艺】from 360' },
          ],
        });
      }
      if (url.includes('/api/v2/bangumi/295201')) {
        return jsonResponse({
          bangumi: {
            episodes: [
              { episodeId: 12714, episodeTitle: '第1期：正片 2026-10-22期' },
              { episodeId: 12715, episodeTitle: '第2期：上 2026-10-22期' },
              { episodeId: 12716, episodeTitle: '第2期：下 2026-10-23期' },
            ],
          },
        });
      }
      if (url.includes('/api/v2/comment/12715')) {
        return jsonResponse({
          success: true,
          comments: [{ p: '1.1,1,16777215,16777215', m: '上期弹幕' }],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=111&title=${encodeURIComponent(
          '后会友期',
        )}&year=2026&episode=2&episode_title=${encodeURIComponent(
          '第20261022期第02期',
        )}`,
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    // 同为第2期的两个候选（22 日 / 23 日），按本地集名日期选中 22 日
    expect(data.platforms[0].episodeId).toBe('12715');
    expect(data.danmu[0].text).toBe('上期弹幕');
  });

  it('带 episode_title 且豆瓣前打分命中时不请求豆瓣（线上 35~49s 超时错绑回归）', async () => {
    // 线上回归：360 源「第20260906期回顾特辑」曾先走豆瓣 play_link（按豆瓣页面
    // 集序取到先导片）导致错绑 + 海外机过盾拖垮 30s 客户端预算；现在打分匹配
    // 必须前置命中并完全跳过豆瓣。
    jest.spyOn(Math, 'random').mockReturnValue(0);
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/match')) {
        return jsonResponse({ success: true, isMatched: false });
      }
      if (url.includes('/api/v2/search/episodes')) {
        return jsonResponse({
          success: true,
          animes: [
            {
              animeTitle: '现在就出发第4季(2026)【综艺】from aiyifan',
              episodes: [
                { episodeId: 16729, episodeTitle: '20260906(回顾特辑)' },
              ],
            },
          ],
        });
      }
      if (url.includes('/api/v2/comment/16729')) {
        return jsonResponse({
          success: true,
          comments: [{ p: '6.6,1,16777215,16777215', m: '回顾特辑弹幕' }],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=37816990&title=${encodeURIComponent(
          '现在就出发第四季',
        )}&year=2026&episode=2&episode_title=${encodeURIComponent(
          '第20260906期回顾特辑',
        )}&variant_episode=2`,
        { headers: { 'x-forwarded-for': '203.0.113.210' } },
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.platforms[0]).toMatchObject({
      platform: 'logvar_episode',
      episodeId: '16729',
    });
    expect(data.danmu[0].text).toBe('回顾特辑弹幕');
    expect(mockFetchDoubanWithVerification).not.toHaveBeenCalled();
  });

  it('打分未命中时仍降级豆瓣提链', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/555/',
      text: async () => DOUBAN_HTML,
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/match')) {
        return jsonResponse({ success: true, isMatched: false });
      }
      if (url.includes('/api/v2/search/episodes')) {
        return jsonResponse({ success: true, animes: [] });
      }
      if (url.includes('/api/v2/comment?url=')) {
        return jsonResponse({
          success: true,
          comments: [{ p: '4.4,1,16777215,16777215', m: '豆瓣降级弹幕' }],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=555&title=${encodeURIComponent(
          '测试降级剧',
        )}&year=2026&episode=1&episode_title=${encodeURIComponent('第1集')}`,
        { headers: { 'x-forwarded-for': '203.0.113.211' } },
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.platforms[0]).toMatchObject({
      platform: 'tencent',
      count: 1,
    });
    expect(data.danmu[0].text).toBe('豆瓣降级弹幕');
  });

  it('打分未命中且豆瓣/caiji 均空时不再重复执行打分匹配', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/666/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/match')) {
        return jsonResponse({ success: true, isMatched: false });
      }
      if (url.includes('/api/v2/search/episodes')) {
        return jsonResponse({ success: true, animes: [] });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=666&title=${encodeURIComponent(
          '查无此剧',
        )}&year=2026&episode=1&episode_title=${encodeURIComponent('第1集')}`,
        { headers: { 'x-forwarded-for': '203.0.113.212' } },
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [],
      platforms: [],
      total: 0,
      message: '未找到"查无此剧"的视频平台链接，无法获取弹幕数据',
    });
    // 打分只允许执行一轮：match 精确一次（前置打分），兜底不再重复
    const matchCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/api/v2/match'),
    );
    expect(matchCalls).toHaveLength(1);
  });

  it('正片带日期时序数硬门槛让位：本地全局序数≠danmu正片编号仍选对（真实数据回归）', async () => {
    // 线上实测回归：本地「第20261029期上」全局序数为 6，但 danmu_api 正片
    // 编号是「第3期上」（本地列表混排沉浸版/加更导致序数错位）——
    // 带日期时不能启用序数硬门槛，否则锁死第6期上
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/111/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/match')) {
        return jsonResponse({ success: true, isMatched: false });
      }
      if (url.includes('/api/v2/search/episodes')) {
        return { ok: false } as Response;
      }
      if (url.includes('/api/v2/search/anime')) {
        return jsonResponse({
          success: true,
          animes: [
            { animeId: 295201, animeTitle: '后会友期(2026)【综艺】from 360' },
            {
              animeId: 295202,
              animeTitle: '后会友期 沉浸版(2026)【综艺】from 360',
            },
          ],
        });
      }
      if (url.includes('/api/v2/bangumi/295201')) {
        return jsonResponse({
          bangumi: {
            episodes: [
              {
                episodeId: 12714,
                episodeTitle: '第1期：再见朋友！出发前采 2026-10-22期',
              },
              {
                episodeId: 12715,
                episodeTitle: '第2期：朋友再见！尴尬 2026-10-22期',
              },
              {
                episodeId: 12716,
                episodeTitle: '抢鲜版：厉娜许飞下周正片抢先看 2026-10-23期',
              },
              {
                episodeId: 12717,
                episodeTitle: '第3期上：话需讲清楚 2026-10-29期',
              },
              {
                episodeId: 12718,
                episodeTitle: '第3期下：这一刻我等了好久 2026-10-29期',
              },
              {
                episodeId: 12719,
                episodeTitle: '加更版：厉娜怒怼许飞现场翻脸 2026-10-23期',
              },
              {
                episodeId: 13086,
                episodeTitle: '第6期上：我需要你看见我 2026-11-19期',
              },
            ],
          },
        });
      }
      if (url.includes('/api/v2/bangumi/295202')) {
        return jsonResponse({
          bangumi: {
            episodes: [
              {
                episodeId: 12800,
                episodeTitle: '沉浸版：许飞厉娜十五年不联系 2026-10-22期',
              },
            ],
          },
        });
      }
      if (url.includes('/api/v2/comment/12717')) {
        return jsonResponse({
          success: true,
          comments: [{ p: '2.2,1,16777215,16777215', m: '第3期上弹幕' }],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=111&title=${encodeURIComponent(
          '后会友期',
        )}&year=2026&episode=6&episode_title=${encodeURIComponent('第20261029期上')}`,
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.platforms[0].episodeId).toBe('12717');
    expect(data.platforms[0].episodeTitle).toContain('第3期上');
    expect(data.danmu[0].text).toBe('第3期上弹幕');
  });

  it('match 错配集数时复核拦截并降级到 search/episodes 正确选集', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/111/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'POST' && url.includes('/api/v2/match')) {
          // danmu_api 按标题相似度把「第2集」错配到第1期
          return jsonResponse({
            success: true,
            isMatched: true,
            matches: [
              {
                episodeId: 12714,
                animeTitle: '后会友期(2026)【综艺】from 360',
                episodeTitle: '【imgo】 第1期：再见朋友！出发前采 2026-10-22期',
              },
            ],
          });
        }
        if (url.includes('/api/v2/search/episodes')) {
          return jsonResponse({
            success: true,
            animes: [
              {
                animeTitle: '后会友期(2026)【综艺】from 360',
                episodes: [
                  {
                    episodeId: 12715,
                    episodeTitle: '【imgo】 第2期：朋友再见！尴尬',
                  },
                ],
              },
            ],
          });
        }
        if (url.includes('/api/v2/comment/')) {
          return jsonResponse({
            success: true,
            comments: [{ p: '21.3,1,16777215,16777215', m: '第二期弹幕' }],
          });
        }
        return { ok: false } as Response;
      },
    );

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=111&title=${encodeURIComponent(
          '后会友期',
        )}&year=2026&episode=2`,
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [{ text: '第二期弹幕', time: 21.3, color: '#FFFFFF', mode: 0 }],
      platforms: [
        {
          platform: 'logvar_episode',
          episodeId: '12715',
          title: '后会友期(2026)【综艺】from 360',
          episodeTitle: '【imgo】 第2期：朋友再见！尴尬',
          count: 1,
        },
      ],
      total: 1,
    });
    // 错配的第1期未被消费
    const commentUrls = fetchMock.mock.calls
      .map(([calledUrl]) => String(calledUrl))
      .filter((url) => url.includes('/api/v2/comment/'));
    expect(commentUrls).toHaveLength(1);
    expect(commentUrls[0]).toContain('12715');
  });

  it('豆瓣与 caiji 均无结果时返回空数据与提示', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/111/',
      text: async () => '<html></html>',
    });
    fetchMock.mockImplementation(async () => ({ ok: false }) as Response);

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=111&title=${encodeURIComponent(
          '不存在的剧',
        )}`,
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      danmu: [],
      platforms: [],
      total: 0,
      message: '未找到"不存在的剧"的视频平台链接，无法获取弹幕数据',
    });
  });

  it('缺少 douban_id 与 title 时返回 400', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/danmu-external'),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'Missing required parameters: douban_id or title',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('编排异常时返回 500 错误结构', async () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const { NextResponse } = await import('next/server');
    const originalJson = NextResponse.json;
    let firstCall = true;
    NextResponse.json = ((...args: Parameters<typeof originalJson>) => {
      if (firstCall) {
        firstCall = false;
        throw new Error('序列化失败');
      }
      return originalJson(...args);
    }) as typeof originalJson;

    try {
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v2/comment?url=')) {
          return jsonResponse({
            success: true,
            comments: [{ p: '1,1,16777215,16777215', m: '弹幕' }],
          });
        }
        return { ok: false } as Response;
      });

      const response = await GET(
        new NextRequest(
          'http://localhost/api/danmu-external?video_url=https://v.qq.com/x/cover/boom.html&title=' +
            encodeURIComponent('测试剧'),
        ),
      );

      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({
        error: '获取外部弹幕失败',
        danmu: [],
      });
      expect(consoleError).toHaveBeenCalledWith(
        '外部弹幕获取失败:',
        expect.any(Error),
      );
    } finally {
      NextResponse.json = originalJson;
    }
  });

  it('拒绝非法 douban_id 且无 title 的请求并返回 400', async () => {
    const response = await GET(
      new NextRequest(
        'http://localhost/api/danmu-external?douban_id=../etc/passwd',
        { headers: { 'x-forwarded-for': '203.0.113.201' } },
      ),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid douban_id',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('video_url 域名伪造子串不会触发 klm URL 查询', async () => {
    fetchMock.mockResolvedValue({ ok: false } as Response);
    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?title=${encodeURIComponent(
          '无弹幕剧集',
        )}&video_url=${encodeURIComponent('http://127.0.0.1/v.qq.com/play.html')}`,
        { headers: { 'x-forwarded-for': '203.0.113.202' } },
      ),
    );

    expect(response.status).toBe(200);
    const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(calledUrls.some((url) => url.includes('/api/v2/comment?url='))).toBe(
      false,
    );
  });

  it('平台链接返回 0 条弹幕时仍兜底调用 danmu_api 标题匹配', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/222/',
      text: async () => DOUBAN_HTML,
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (
        url.includes('/api/v2/comment?url=') ||
        url.includes('lyz05.cn') ||
        url.includes('smone.us') ||
        url.includes('danmu.icu')
      ) {
        return { ok: false } as Response;
      }
      if (url.includes('/api/v2/match')) {
        return jsonResponse({
          success: true,
          isMatched: true,
          matches: [
            {
              episodeId: 8801,
              animeTitle: '测试剧(2026)',
              episodeTitle: '第1集',
            },
          ],
        });
      }
      if (url.includes('/api/v2/comment/8801')) {
        return jsonResponse({
          success: true,
          comments: [{ p: '1.5,1,16777215,16777215', m: '标题匹配兜底弹幕' }],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=222&title=${encodeURIComponent(
          '测试剧',
        )}&year=2026&episode=1`,
        { headers: { 'x-forwarded-for': '203.0.113.203' } },
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.platforms[0].platform).toBe('logvar_episode');
    expect(data.danmu[0].text).toBe('标题匹配兜底弹幕');
  });

  it('常规剧集缺失目标集数时不误绑其他已编号集数', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v2/match')) {
        return jsonResponse({
          success: true,
          isMatched: true,
          matches: [
            {
              episodeId: 9001,
              animeTitle: '常规剧(2026)',
              episodeTitle: '第1集',
            },
          ],
        });
      }
      if (url.includes('/api/v2/search/episodes')) {
        return jsonResponse({
          success: true,
          animes: [
            {
              animeTitle: '常规剧(2026)',
              episodes: [{ episodeId: 9001, episodeTitle: '第1集' }],
            },
          ],
        });
      }
      if (url.includes('/api/v2/search/anime')) {
        return jsonResponse({
          success: true,
          animes: [{ animeId: 900, animeTitle: '常规剧(2026)' }],
        });
      }
      if (url.includes('/api/v2/bangumi/900')) {
        return jsonResponse({
          bangumi: {
            episodes: [{ episodeId: 9001, episodeTitle: '第1集' }],
          },
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?title=${encodeURIComponent(
          '常规剧',
        )}&year=2026&episode=15&episode_title=${encodeURIComponent('第15集')}`,
        { headers: { 'x-forwarded-for': '203.0.113.204' } },
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.danmu).toEqual([]);
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes('/api/v2/comment/9001'),
      ),
    ).toBe(false);
  });

  it('豆瓣仅返回首集链接且请求第 3 集时不回退首集，转由采集按 $$$ 分组与零填充集号解析并解码 XML', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/333/',
      text: async () =>
        `<html>${DOUBAN_HTML}<a href="https://v.qq.com/x/cover/onlyep1.html">play</a></html>`,
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('caiji.cyou') && url.includes('wd=')) {
        return jsonResponse({
          list: [{ vod_id: 77, vod_name: '采集多源剧' }],
        });
      }
      if (url.includes('caiji.cyou') && url.includes('ac=detail')) {
        return jsonResponse({
          list: [
            {
              vod_id: 77,
              vod_play_url:
                'unknown$https://cdn.example/1.m3u8$$$01$https://v.qq.com/x/cover/ep1.html#EP03$https://www.iqiyi.com/v_ep03.html',
            },
          ],
        });
      }
      if (url.includes('fc.lyz05.cn')) {
        return textResponse(
          '<d p="12,1,25,0"><![CDATA[A &amp; B &lt;3]]></d><d p="13,1,25,16777215">燃</d>',
        );
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=333&title=${encodeURIComponent(
          '采集多源剧',
        )}&episode=3`,
        { headers: { 'x-forwarded-for': '203.0.113.205' } },
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.platforms).toEqual([
      {
        platform: 'iqiyi_caiji',
        url: 'https://www.iqiyi.com/v_ep03.html',
        count: 2,
      },
    ]);
    expect(data.danmu).toEqual([
      { text: 'A & B <3', time: 12, color: '#000000', mode: 0 },
      { text: '燃', time: 13, color: '#FFFFFF', mode: 0 },
    ]);
  });

  it('采集缺失目标集数时不回退到第 1 集链接', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('caiji.cyou') && url.includes('wd=')) {
        return jsonResponse({
          list: [{ vod_id: 88, vod_name: '短剧' }],
        });
      }
      if (url.includes('caiji.cyou') && url.includes('ac=detail')) {
        return jsonResponse({
          list: [
            {
              vod_id: 88,
              vod_play_url: '第01集$https://v.qq.com/x/cover/ep1.html',
            },
          ],
        });
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?title=${encodeURIComponent(
          '短剧',
        )}&episode=5`,
        { headers: { 'x-forwarded-for': '203.0.113.206' } },
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.danmu).toEqual([]);
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes('ep1.html'),
      ),
    ).toBe(false);
  });

  it('danmu.icu 过滤越界时间与非法颜色并保留合法弹幕', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      url: 'https://movie.douban.com/subject/444/',
      text: async () => DOUBAN_HTML,
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('api.danmu.icu')) {
        return textResponse(
          JSON.stringify({
            code: 23,
            danmuku: [
              [5, 'top', 'not-a-color', '', '666'],
              [-2, 'right', '#123456', '', '负时间'],
              [90000, 'right', '#123456', '', '超大时间'],
              [8, 'bottom', '#abcdef', '', '有效弹幕'],
            ],
          }),
        );
      }
      return { ok: false } as Response;
    });

    const response = await GET(
      new NextRequest(
        `http://localhost/api/danmu-external?douban_id=444&title=${encodeURIComponent(
          'JSON源测试剧',
        )}`,
        { headers: { 'x-forwarded-for': '203.0.113.207' } },
      ),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.danmu).toEqual([
      { text: '666', time: 5, color: '#FFFFFF', mode: 1 },
      { text: '有效弹幕', time: 8, color: '#ABCDEF', mode: 2 },
    ]);
  });
});
