/**
 * @jest-environment node
 */

jest.mock('@/lib/db', () => ({
  db: {
    getCache: jest.fn().mockResolvedValue(null),
    setCache: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@/lib/url-safety', () => ({
  safeFetch: jest.fn(),
}));

import { db } from '@/lib/db';
import { safeFetch } from '@/lib/url-safety';

import {
  parseBaiduBaikeCard,
  parseBingSearchHtml,
  parseDuckDuckGoHtml,
  performWebSearch,
} from './web-search.server';

describe('ai-agent web-search.server', () => {
  const mockedSafeFetch = safeFetch as jest.MockedFunction<typeof safeFetch>;
  const mockedGetCache = db.getCache as jest.MockedFunction<typeof db.getCache>;
  const mockedSetCache = db.setCache as jest.MockedFunction<typeof db.setCache>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetCache.mockResolvedValue(null);
    delete process.env.BOCHA_API_KEY;
    delete process.env.TAVILY_API_KEY;
    delete process.env.SERPER_API_KEY;
    delete process.env.SEARXNG_URL;
  });

  it('cancels the active provider and skips fallback after the caller stops', async () => {
    const controller = new AbortController();
    mockedSafeFetch.mockImplementation(async (_url, init) => {
      controller.abort();
      init?.signal?.throwIfAborted();
      return new Response('');
    });
    await expect(
      performWebSearch('三体', 3, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(mockedSafeFetch).toHaveBeenCalledTimes(1);
    expect(mockedSetCache).not.toHaveBeenCalled();
  });

  it('stops fallback when the overall search deadline expires', async () => {
    const deadline = new AbortController();
    const timers = jest
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValueOnce(deadline.signal);
    try {
      mockedSafeFetch.mockResolvedValueOnce(new Response(''));
      mockedSafeFetch.mockImplementationOnce(async (_url, init) => {
        deadline.abort(new DOMException('搜索超时', 'TimeoutError'));
        init?.signal?.throwIfAborted();
        return new Response('');
      });
      await expect(performWebSearch('三体')).rejects.toMatchObject({
        name: 'TimeoutError',
      });
      expect(timers).toHaveBeenNthCalledWith(1, 12000);
      expect(mockedSafeFetch).toHaveBeenCalledTimes(2);
      expect(mockedSetCache).not.toHaveBeenCalled();
    } finally {
      timers.mockRestore();
    }
  });

  it('preserves the SearXNG subpath and distinguishes long queries and limits', async () => {
    process.env.SEARXNG_URL = 'https://example.test/searxng/';
    mockedSafeFetch.mockImplementation(async () =>
      Response.json({
        results: [{ title: '结果', url: 'https://example.test/result' }],
      }),
    );
    const prefix = '长关键词'.repeat(8);
    for (const [suffix, limit] of [
      ['甲', 3],
      ['乙', 3],
      ['甲', 4],
    ] as const)
      await performWebSearch(prefix + suffix, limit);
    expect(new Set(mockedGetCache.mock.calls.map((call) => call[0])).size).toBe(
      3,
    );
    expect(new URL(mockedSafeFetch.mock.calls[0][0]).pathname).toBe(
      '/searxng/search',
    );
  });

  it('parses Bing search HTML results and deduplicates URLs', () => {
    const html = `
      <ol id="b_results">
        <li class="b_algo">
          <h2><a href="https://example.com/show-1">庆余年第二季 剧情简介</a></h2>
          <div class="b_caption"><p>范闲回归京都后的故事。</p></div>
        </li>
        <li class="b_algo">
          <h2><a href="https://example.com/show-1">重复链接</a></h2>
          <div class="b_caption"><p>应该被去重。</p></div>
        </li>
        <li class="b_algo">
          <h2><a href="javascript:void(0)">非法链接</a></h2>
          <div class="b_caption"><p>应该被过滤。</p></div>
        </li>
      </ol>
    `;

    const results = parseBingSearchHtml(html, 5);
    expect(results).toEqual([
      {
        title: '庆余年第二季 剧情简介',
        url: 'https://example.com/show-1',
        snippet: '范闲回归京都后的故事。',
        source: 'bing',
      },
    ]);
  });

  it('parses DuckDuckGo HTML and unwraps uddg redirect URLs', () => {
    const html = `
      <div class="result">
        <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fzh.wikipedia.org%2Fwiki%2F%25E7%25B9%2581%25E8%258A%25B1">繁花 - 维基百科</a>
        <a class="result__snippet">电视剧《繁花》改编自金宇澄同名小说。</a>
      </div>
    `;

    const results = parseDuckDuckGoHtml(html, 5);
    expect(results).toEqual([
      {
        title: '繁花 - 维基百科',
        url: 'https://zh.wikipedia.org/wiki/%E7%B9%81%E8%8A%B1',
        snippet: '电视剧《繁花》改编自金宇澄同名小说。',
        source: 'duckduckgo',
      },
    ]);
  });

  it('uses news RSS for release updates and preserves citation metadata', async () => {
    const query = '流浪地球3 & 定档';
    mockedSafeFetch.mockResolvedValueOnce(
      new Response(`<rss><channel>
      <item><title>无效链接</title><link>javascript:void(0)</link></item>
      <item><title>电影定档 - 电影频道</title>
        <link>https://news.google.com/rss/articles/123</link>
        <pubDate>Wed, 25 Nov 2026 15:59:00 GMT</pubDate>
        <source>电影频道</source></item>
    </channel></rss>`),
    );
    const result = await performWebSearch(query, 1);
    const endpoint = new URL(mockedSafeFetch.mock.calls[0][0]);
    expect(endpoint.host).toBe('news.google.com');
    expect(endpoint.searchParams.get('q')).toBe(query);
    expect(result).toMatchObject({
      engine: 'google-news',
      results: [
        {
          title: '电影定档 - 电影频道',
          url: 'https://news.google.com/rss/articles/123',
          snippet: '2026-11-25 · 电影频道',
          source: 'google-news',
        },
      ],
    });
    expect(mockedSafeFetch).toHaveBeenCalledTimes(1);
  });

  it('falls back from unavailable news to Chinese web results with direct links', async () => {
    mockedSafeFetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const row = `<li class="res-list"><h3><a href="https://www.so.com/link?m=123"
      data-mdurl="https://example.com/film">影片报道</a></h3>
      <p class="res-list-summary">影片已宣布上映日期。</p></li>`;
    mockedSafeFetch.mockResolvedValueOnce(
      new Response(`<ol id="main">
      <li class="res-list"><h3><a href="https://image.so.com/">相关图片</a></h3></li>
      ${row}${row}</ol>`),
    );
    const result = await performWebSearch('新片上映时间');
    expect(new URL(mockedSafeFetch.mock.calls[1][0]).host).toBe('www.so.com');
    expect(result.results).toEqual([
      {
        title: '影片报道',
        url: 'https://example.com/film',
        snippet: '影片已宣布上映日期。',
        source: 'so360',
      },
    ]);
    expect(result.engine).toBe('so360');
  });

  it('falls back to Wikipedia when general web providers return empty results', async () => {
    mockedSafeFetch
      .mockResolvedValueOnce(new Response(''))
      .mockResolvedValueOnce({
        ok: true,
        text: async () => '<html><body></body></html>',
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        text: async () => '<html><body></body></html>',
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          query: {
            search: [
              {
                title: '三体 (中国电视剧)',
                snippet:
                  '<span class="searchmatch">三体</span> 改编自刘慈欣科幻小说。',
              },
            ],
          },
        }),
      } as Response);

    const response = await performWebSearch('三体 电视剧', 3);
    expect(response.engine).toBe('wikipedia');
    expect(response.results).toHaveLength(1);
    expect(response.results[0]).toMatchObject({
      title: '三体 (中国电视剧)',
      snippet: '三体 改编自刘慈欣科幻小说。',
      source: 'wikipedia',
    });
    expect(mockedSetCache).toHaveBeenCalledTimes(1);
  });

  it('parses Baidu Baike card payload cleanly', () => {
    const items = parseBaiduBaikeCard({
      title: '长安的荔枝',
      url: 'https://baike.baidu.com/item/%E9%95%BF%E5%AE%89%E7%9A%84%E8%8D%94%E6%9E%9D',
      abstract: '改编自马伯庸同名小说。',
      card: [{ name: '主演', value: ['雷佳音', '岳云鹏'] }],
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      title: '长安的荔枝 - 百度百科',
      source: 'baike',
    });
    expect(items[0].snippet).toContain('主演:雷佳音/岳云鹏');
  });
});
