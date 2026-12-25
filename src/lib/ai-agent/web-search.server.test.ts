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
  filterRelevantWebResults,
  parseBaiduBaikeCard,
  parseBingSearchHtml,
  parseDuckDuckGoHtml,
  parseDuckDuckGoLiteHtml,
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

  it('parses DuckDuckGo Lite HTML and falls back to Lite when HTML endpoint returns 202', async () => {
    const liteHtml = `
      <table>
        <tr>
          <td><a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fqing3">《庆余年第三季》播出时间汇总</a></td>
        </tr>
        <tr>
          <td class="result-snippet">《庆余年第三季》最新制作与定档进展。</td>
        </tr>
      </table>
    `;

    expect(parseDuckDuckGoLiteHtml(liteHtml, 5)).toEqual([
      {
        title: '《庆余年第三季》播出时间汇总',
        url: 'https://example.com/qing3',
        snippet: '《庆余年第三季》最新制作与定档进展。',
        source: 'duckduckgo',
      },
    ]);

    mockedSafeFetch
      .mockResolvedValueOnce(new Response(''))
      .mockResolvedValueOnce(new Response('', { status: 202 }))
      .mockResolvedValueOnce(new Response(liteHtml, { status: 200 }));

    const response = await performWebSearch('庆余年第三季 什么时候播', 3);
    expect(response.engine).toBe('duckduckgo');
    expect(response.results).toHaveLength(1);
    expect(new URL(mockedSafeFetch.mock.calls[2][0]).host).toBe(
      'lite.duckduckgo.com',
    );
  });

  it('filters out poisoned dictionary entries, decoys, and prefix-truncated results', () => {
    const dictAndDecoy = filterRelevantWebResults('庆余年第三季 什么时候播', [
      {
        title: '庆（汉语文字）_百度百科',
        url: 'https://baike.baidu.com/item/%E5%BA%86/579325',
        snippet: '字义名词化，表示可庆贺的事情或日子。',
        source: 'bing',
      },
      {
        title: '庆 qìng - 汉典',
        url: 'https://www.zdic.net/hans/%E5%BA%86',
        snippet: '庆，贺也——《广雅·释言》',
        source: 'bing',
      },
      {
        title: '4399小游戏大全',
        url: 'https://www.4399.com/',
        snippet: '在线小游戏免费畅玩',
        source: 'bing',
      },
      {
        title: '中国好声音 (第二季)',
        url: 'https://zh.wikipedia.org/wiki/test',
        snippet: '《中国好声音》第二季，于2013年播出。',
        source: 'wikipedia',
      },
      {
        title: '《庆余年第三季》最新播出时间表',
        url: 'https://example.com/qyn3',
        snippet: '腾讯视频预计下半年上线。',
        source: 'duckduckgo',
      },
    ]);
    expect(dictAndDecoy.map((item) => item.url)).toEqual([
      'https://example.com/qyn3',
    ]);

    const aiTruncated = filterRelevantWebResults('AI 电影 推荐', [
      {
        title: 'AI工具集官网 | 1000+ AI工具集合',
        url: 'https://ai-bot.cn/',
        snippet: '收录国内外热门人工智能公司和工具导航。',
        source: 'bing',
      },
      {
        title: '五部高分AI电影推荐',
        url: 'https://example.com/ai-films',
        snippet: '精选五部值得一看的人工智能科幻电影。',
        source: 'so360',
      },
    ]);
    expect(aiTruncated.map((item) => item.url)).toEqual([
      'https://example.com/ai-films',
    ]);

    const prefixTruncated = filterRelevantWebResults('唐朝诡事录之长安 剧情', [
      {
        title: '唐朝（中国历史朝代）_百度百科',
        url: 'https://baike.baidu.com/item/%E5%94%90%E6%9C%9D',
        snippet: '唐朝是中国历史上继隋朝之后的大一统中原王朝。',
        source: 'bing',
      },
      {
        title: '唐朝诡事录之长安剧情介绍',
        url: 'https://example.com/tanggui',
        snippet: '卢凌风与苏无名回到长安破案。',
        source: 'so360',
      },
    ]);
    expect(prefixTruncated.map((item) => item.url)).toEqual([
      'https://example.com/tanggui',
    ]);

    const synonymQuery = filterRelevantWebResults('逐玉 播出时间', [
      {
        title: '《逐玉》定档5月开播',
        url: 'https://example.com/zhuyu',
        snippet: '张凌赫田曦薇主演古装剧将于五月上线。',
        source: 'so360',
      },
    ]);
    expect(synonymQuery).toHaveLength(1);
  });

  it('skips irrelevant fallback results instead of returning and caching them', async () => {
    mockedSafeFetch
      .mockResolvedValueOnce(
        new Response(`<ol id="main">
          <li class="res-list">
            <h3><a href="https://www.zdic.net/hans/%E8%97%8F">藏 cáng - 汉典</a></h3>
            <p class="res-list-summary">藏字的汉语释义与组词。</p>
          </li>
        </ol>`),
      )
      .mockResolvedValueOnce(
        new Response(`
          <div class="result">
            <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fzanghai">《藏海传》定档播出时间</a>
            <a class="result__snippet">郑晓龙执导、肖战主演的《藏海传》宣布开播日期。</a>
          </div>
        `),
      );

    const response = await performWebSearch('藏海传 什么时候播', 3);
    expect(response.engine).toBe('duckduckgo');
    expect(response.results[0].url).toBe('https://example.com/zanghai');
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

  it('cancels non-ok response body and falls back safely on oversized HTML response', async () => {
    const cancel = jest.fn(async () => undefined);
    mockedSafeFetch
      // so360: 500 -> cancelBody
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        headers: new Headers(),
        body: { cancel },
      } as unknown as Response)
      // duckduckgo: 5MB HTML -> readResponseTextWithLimit cancels and throws PayloadTooLargeError
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': String(5 * 1024 * 1024) }),
        body: { cancel, getReader: jest.fn() },
      } as unknown as Response)
      // baike: 空卡片继续降级
      .mockResolvedValueOnce(Response.json({}))
      // wikipedia: 成功兜底
      .mockResolvedValueOnce(
        Response.json({
          query: {
            search: [{ title: '正常兜底', snippet: '三体 电视剧简介' }],
          },
        }),
      );

    const warn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    try {
      const response = await performWebSearch('三体', 3);
      expect(response.engine).toBe('wikipedia');
      expect(cancel).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });
});
