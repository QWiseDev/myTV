import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';

import { SiteProvider } from '@/components/SiteProvider';

import { usePlayPageAiTools } from './usePlayPageAiTools';

function wrapper({ children }: { children: ReactNode }) {
  return (
    <SiteProvider siteName='测试影视站' announcement='测试站点公告'>
      {children}
    </SiteProvider>
  );
}

describe('usePlayPageAiTools', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('exposes live playback info, site info, site search, and web_search tools', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/douban/details')) {
        return {
          ok: true,
          json: async () => ({
            rate: '8.7',
            directors: ['王家卫'],
            casts: ['胡歌', '马伊琍'],
            genres: ['剧情'],
            intro: '九十年代上海黄河路的故事。',
          }),
        } as Response;
      }
      if (url === '/api/server-config') {
        return {
          ok: true,
          json: async () => ({
            SiteName: '卡拉米影视',
            Version: '5.7.0-beta',
            GuestEnabled: true,
          }),
        } as Response;
      }
      if (url === '/api/search/resources') {
        return {
          ok: true,
          json: async () => [
            { key: 'iqiyi', name: '爱奇艺资源' },
            { key: 'disabled_src', name: '禁用源', disabled: true },
          ],
        } as Response;
      }
      if (url.startsWith('/api/search?q=')) {
        return {
          ok: true,
          json: async () => ({
            results: [
              {
                id: '101',
                title: '繁花',
                year: '2023',
                source: 'iqiyi',
                source_name: '爱奇艺资源',
                episodes: ['u1', 'u2', 'u3'],
                episodes_titles: ['第1集', '第2集', '第3集'],
                poster: 'https://img.example.com/fanhua.jpg',
                actors: '胡歌,马伊琍,唐嫣',
                remarks: '全30集',
              },
            ],
          }),
        } as Response;
      }
      if (url === '/api/favorites') {
        return {
          ok: true,
          json: async () => ({
            'iqiyi+202': {
              title: '长安十二时辰',
              year: '2019',
              total_episodes: 48,
              source_name: '爱奇艺资源',
              cover: '',
              save_time: 1730000000000,
              search_title: '长安十二时辰',
            },
          }),
        } as Response;
      }
      if (url === '/api/ai-agent/media-search') {
        return {
          ok: true,
          json: async () => ({
            query: '繁花',
            douban: { id: 34874432, title: '繁花', rating: 8.7 },
            tmdb: { configured: true, id: 12345, title: '繁花' },
            results: [
              {
                title: '繁花 (2023) - 豆瓣',
                url: 'https://movie.douban.com/subject/34874432/',
                snippet: '王家卫执导。',
                source: 'douban',
              },
            ],
          }),
        } as Response;
      }
      if (url === '/api/ai-agent/web-search') {
        return {
          ok: true,
          json: async () => ({
            query: '繁花 结局',
            engine: 'bing',
            results: [
              {
                title: '繁花大结局解析',
                url: 'https://example.com/ending',
                snippet: '宝总退出股市。',
                source: 'bing',
              },
            ],
          }),
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const artPlayerRef = {
      current: {
        video: {
          currentTime: 615,
          duration: 2700,
          paused: false,
          playbackRate: 1.25,
        },
      },
    } as never;

    const { result } = renderHook(
      () =>
        usePlayPageAiTools({
          videoTitle: '繁花',
          videoYear: '2023',
          videoDoubanId: 34874432,
          currentSource: 'iqiyi',
          currentId: '101',
          currentEpisodeIndex: 2,
          totalEpisodes: 30,
          videoDuration: 2700,
          detail: {
            id: '101',
            title: '繁花',
            poster: '',
            episodes: Array.from({ length: 30 }, (_, i) => `u${i}`),
            episodes_titles: Array.from(
              { length: 30 },
              (_, i) => `第${i + 1}集`,
            ),
            source: 'iqiyi',
            source_name: '爱奇艺资源',
            year: '2023',
            class: '剧情',
            remarks: '全30集',
          },
          movieDetails: null,
          bangumiDetails: null,
          availableSources: [],
          favorited: true,
          playRecords: {
            'iqiyi+101': {
              title: '繁花',
              year: '2023',
              source_name: '爱奇艺资源',
              cover: '',
              index: 3,
              total_episodes: 30,
              play_time: 1200,
              total_time: 2400,
              save_time: 1730000000000,
              search_title: '繁花',
            },
          },
          artPlayerRef,
        }),
      { wrapper },
    );

    const tools = result.current;
    expect(tools.map((t) => t.name)).toEqual([
      'get_playback_info',
      'get_user_watch_history',
      'get_site_info',
      'search_site_videos',
      'search_media_info',
      'web_search',
    ]);

    const playbackResult = (await tools[0].execute({})) as {
      title: string;
      favorited: boolean;
      playback: {
        currentEpisodeNumber: number;
        currentEpisodeTitle: string;
        currentTimeFormatted: string;
        durationFormatted: string;
        status: string;
        playbackRate: number;
      };
      details: { rating: string; directors: string[] };
    };
    expect(playbackResult.title).toBe('繁花');
    expect(playbackResult.favorited).toBe(true);
    expect(playbackResult.playback).toMatchObject({
      currentEpisodeNumber: 3,
      currentEpisodeTitle: '第3集',
      currentTimeFormatted: '10:15',
      durationFormatted: '45:00',
      status: 'playing',
      playbackRate: 1.25,
    });
    expect(playbackResult.details.rating).toBe('8.7');
    expect(playbackResult.details.directors).toEqual(['王家卫']);

    const historyResult = (await tools[1].execute({})) as {
      totalHistoryCount: number;
      watchHistory: Array<{ title: string; progressPercent: number }>;
      favorites: Array<{ title: string }>;
    };
    expect(historyResult.totalHistoryCount).toBe(1);
    expect(historyResult.watchHistory[0]).toMatchObject({
      title: '繁花',
      progressPercent: 50,
    });
    expect(historyResult.favorites[0].title).toBe('长安十二时辰');

    const siteResult = (await tools[2].execute({})) as {
      siteName: string;
      version: string;
      announcement: string;
      availableSourcesTotal: number;
    };
    expect(siteResult).toMatchObject({
      siteName: '卡拉米影视',
      version: '5.7.0-beta',
      announcement: '测试站点公告',
      availableSourcesTotal: 1,
    });

    const siteSearchResult = (await tools[3].execute({
      query: '繁花',
    })) as {
      results: Array<{
        title: string;
        poster: string;
        actors: string;
        playPath: string;
      }>;
    };
    expect(siteSearchResult.results[0]).toMatchObject({
      title: '繁花',
      poster: 'https://img.example.com/fanhua.jpg',
      actors: '胡歌,马伊琍,唐嫣',
      playPath: '/play?source=iqiyi&id=101&title=%E7%B9%81%E8%8A%B1&year=2023',
    });

    const mediaSearchResult = (await tools[4].execute({
      query: '繁花',
    })) as {
      douban: { rating: number };
      results: Array<{ source: string }>;
    };
    expect(mediaSearchResult.douban.rating).toBe(8.7);
    expect(mediaSearchResult.results[0].source).toBe('douban');

    const webSearchResult = (await tools[5].execute({
      query: '繁花 结局',
    })) as {
      engine: string;
      results: Array<{ title: string }>;
    };
    expect(webSearchResult.engine).toBe('bing');
    expect(webSearchResult.results[0].title).toBe('繁花大结局解析');
  });
});
