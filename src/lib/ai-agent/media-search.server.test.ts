/**
 * @jest-environment node
 */

jest.mock('@/lib/db', () => ({
  db: {
    getCache: jest.fn().mockResolvedValue(null),
    setCache: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@/lib/config', () => ({
  getConfig: jest.fn(),
}));

jest.mock('@/lib/douban-anti-crawler', () => ({
  fetchDoubanWithVerification: jest.fn(),
}));

import { getConfig } from '@/lib/config';
import { db } from '@/lib/db';
import { fetchDoubanWithVerification } from '@/lib/douban-anti-crawler';

import { normalizeMediaQuery, performMediaSearch } from './media-search.server';

describe('ai-agent media-search.server', () => {
  const originalFetch = global.fetch;
  const mockedGetConfig = getConfig as jest.MockedFunction<typeof getConfig>;
  const mockedDoubanFetch = fetchDoubanWithVerification as jest.MockedFunction<
    typeof fetchDoubanWithVerification
  >;
  const mockedGetCache = db.getCache as jest.MockedFunction<typeof db.getCache>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetCache.mockResolvedValue(null);
    mockedGetConfig.mockResolvedValue({
      SiteConfig: {
        TMDBApiKey: 'test-tmdb-key',
      },
    } as never);
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('keeps single-character titles and years that belong to the title', () => {
    expect(normalizeMediaQuery('影').variants).toEqual(['影']);
    expect(normalizeMediaQuery('2001太空漫游 HD国语')).toMatchObject({
      variants: expect.arrayContaining(['2001太空漫游']),
      inferredYear: undefined,
    });
    expect(normalizeMediaQuery('2001太空漫游').variants[0]).toBe(
      '2001太空漫游',
    );
  });

  it('uses distinct cache keys for episodes of the same long title', async () => {
    mockedGetCache.mockResolvedValue({ tmdb: { id: 1 } });
    for (const episodeNumber of [1, 20])
      await performMediaSearch({ query: '长片名'.repeat(12), episodeNumber });
    expect(mockedGetCache.mock.calls[0][0]).not.toBe(
      mockedGetCache.mock.calls[1][0],
    );
  });

  it('normalizes noisy resource titles with attached year and quality tags', () => {
    const parsed = normalizeMediaQuery('长安的荔枝2025 HD国语');
    expect(parsed.inferredYear).toBe('2025');
    expect(parsed.variants[0]).toBe('长安的荔枝');
  });

  it('skips comments unless requested', async () => {
    mockedDoubanFetch.mockImplementation(async () =>
      Response.json({ title: '影' }),
    );
    const result = await performMediaSearch({ doubanId: 1 });
    expect(result.douban?.title).toBe('影');
    expect(mockedDoubanFetch).toHaveBeenCalledTimes(1);
  });

  it('aggregates Douban details + hot comments and TMDB details + episode info', async () => {
    mockedDoubanFetch.mockImplementation(async (url: string) => {
      if (url.includes('subject_suggest')) {
        return {
          ok: true,
          json: async () => [
            { id: '36185502', title: '长安的荔枝', year: '2025', type: 'tv' },
          ],
        } as Response;
      }
      if (url.includes('/interests')) {
        return {
          ok: true,
          json: async () => ({
            interests: [
              {
                comment: '节奏紧凑，还原马伯庸原著精髓。',
                vote_count: 320,
                create_time: '2025-06-10',
                rating: { value: 5 },
              },
            ],
          }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          id: '36185502',
          title: '长安的荔枝',
          year: '2025',
          intro: '大唐小吏李善德千里运送鲜荔枝的故事。',
          genres: ['剧情', '古装'],
          rating: { value: 8.2, count: 12000 },
          directors: [{ name: '曹盾' }],
          actors: [{ name: '雷佳音', roles: ['饰 李善德'] }],
        }),
      } as Response;
    });

    let seasonRequested = false;
    let requestedSeasonBeforeDetailsResolved = false;
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/search/multi')) {
        return {
          ok: true,
          json: async () => ({
            results: [
              {
                id: 245678,
                media_type: 'tv',
                name: '长安的荔枝',
                first_air_date: '2025-06-07',
                popularity: 95,
              },
            ],
          }),
        } as Response;
      }
      if (url.includes('/season/1')) {
        seasonRequested = true;
        return {
          ok: true,
          json: async () => ({
            season_number: 1,
            episodes: [
              {
                episode_number: 2,
                name: '第 2 集',
                air_date: '2025-06-07',
                overview: '李善德接下荔枝使差事。',
              },
            ],
          }),
        } as Response;
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
      requestedSeasonBeforeDetailsResolved = seasonRequested;
      return {
        ok: true,
        json: async () => ({
          id: 245678,
          name: '长安的荔枝',
          first_air_date: '2025-06-07',
          vote_average: 7.9,
          vote_count: 88,
          overview: '唐天宝年间转运鲜荔枝的传奇。',
          genres: [{ name: '剧情' }],
          number_of_episodes: 35,
          credits: {
            cast: [{ name: '雷佳音', character: '李善德' }],
            crew: [{ name: '曹盾', job: 'Director' }],
          },
        }),
      } as Response;
    }) as unknown as typeof fetch;

    const result = await performMediaSearch({
      query: '长安的荔枝2025 HD国语',
      episodeNumber: 2,
      includeComments: true,
    });
    expect(requestedSeasonBeforeDetailsResolved).toBe(true);

    expect(result.douban).toMatchObject({
      id: 36185502,
      title: '长安的荔枝',
      rating: 8.2,
    });
    expect(result.douban?.hotComments?.[0]?.comment).toContain('马伯庸');
    expect(result.tmdb).toMatchObject({
      configured: true,
      id: 245678,
      mediaType: 'tv',
      rating: 7.9,
      episodeDetail: {
        seasonNumber: 1,
        episodeNumber: 2,
        overview: '李善德接下荔枝使差事。',
      },
    });
    expect(result.results.map((r) => r.source)).toEqual(['douban', 'tmdb']);
  });

  it('floors floating-point episodeNumber when querying TMDB episode details', async () => {
    mockedDoubanFetch.mockResolvedValue(new Response(null, { status: 404 }));
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/search/multi')) {
        return Response.json({
          results: [{ id: 42, media_type: 'tv', name: '测试剧集' }],
        });
      }
      if (url.includes('/season/1')) {
        return Response.json({
          season_number: 1,
          episodes: [
            { episode_number: 2, name: '第二集', overview: '规范化后命中' },
          ],
        });
      }
      return Response.json({ id: 42, name: '测试剧集' });
    }) as unknown as typeof fetch;

    const result = await performMediaSearch({
      query: '测试剧集',
      episodeNumber: 2.8,
    });
    expect(result.tmdb.episodeDetail).toMatchObject({
      seasonNumber: 1,
      episodeNumber: 2,
      name: '第二集',
    });
  });
});
