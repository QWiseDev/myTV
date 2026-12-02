import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';

import { SiteProvider } from '@/components/SiteProvider';

import { useSiteAiTools } from './useSiteAiTools';

function wrapper({ children }: { children: ReactNode }) {
  return (
    <SiteProvider siteName='测试影视站' announcement='测试站点公告'>
      {children}
    </SiteProvider>
  );
}

describe('useSiteAiTools', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('registers site-wide tools without play-page get_playback_info', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/playrecords')) {
        return {
          ok: true,
          json: async () => ({
            records: {
              'src+1': {
                title: '漫长的季节',
                year: '2023',
                index: 6,
                total_episodes: 12,
                play_time: 1200,
                total_time: 3600,
                save_time: 1730000000000,
                source_name: '测试源',
              },
            },
          }),
        } as Response;
      }
      if (url === '/api/favorites') {
        return {
          ok: true,
          json: async () => ({
            'src+2': {
              title: '三体',
              year: '2023',
              total_episodes: 30,
              save_time: 1730000001000,
              source_name: '测试源',
            },
          }),
        } as Response;
      }
      if (url.startsWith('/api/search?q=')) {
        return {
          ok: true,
          json: async () => ({
            results: [
              {
                id: '42',
                title: '漫长的季节',
                source: 'iqiyi',
                source_name: '测试源',
                poster: 'https://img.example.com/poster.jpg',
                year: '2023',
                episodes: ['e1', 'e2'],
              },
            ],
          }),
        } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    });
    global.fetch = fetchMock as typeof fetch;

    const { result } = renderHook(() => useSiteAiTools(), { wrapper });
    const names = result.current.map((tool) => tool.name);

    expect(names).toEqual([
      'get_user_watch_history',
      'get_site_info',
      'search_site_videos',
      'search_media_info',
      'web_search',
    ]);
    expect(names).not.toContain('get_playback_info');

    const historyTool = result.current.find(
      (t) => t.name === 'get_user_watch_history',
    );
    const pendingHistory = historyTool?.execute({ limit: 10 });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/favorites',
      expect.any(Object),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/playrecords?limit=10',
      expect.any(Object),
    );
    const historyRes = (await pendingHistory) as {
      totalHistoryCount: number;
      totalFavoritesCount: number;
      watchHistory: Array<{ title: string }>;
      favorites: Array<{ title: string }>;
    };
    expect(historyRes.totalHistoryCount).toBe(1);
    expect(historyRes.watchHistory[0].title).toBe('漫长的季节');
    expect(historyRes.totalFavoritesCount).toBe(1);
    expect(historyRes.favorites[0].title).toBe('三体');

    const searchTool = result.current.find(
      (t) => t.name === 'search_site_videos',
    );
    const searchRes = (await searchTool?.execute({
      query: '漫长的季节',
    })) as { results: Array<{ title: string; playPath: string }> };
    expect(searchRes.results).toHaveLength(1);
    expect(searchRes.results[0].playPath).toContain('/play?');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/search?q=%E6%BC%AB%E9%95%BF%E7%9A%84%E5%AD%A3%E8%8A%82&mode=fast',
      expect.any(Object),
    );
  });
});
