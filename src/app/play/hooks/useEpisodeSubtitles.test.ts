import { renderHook, waitFor } from '@testing-library/react';

const mockCacheGet = jest.fn();
const mockCacheSet = jest.fn();

jest.mock('@/lib/client-cache', () => ({
  ClientCache: {
    get: (...args: unknown[]) => mockCacheGet(...args),
    set: (...args: unknown[]) => mockCacheSet(...args),
  },
}));

import {
  resetEpisodeSubtitlesCacheForTest,
  useEpisodeSubtitles,
} from './useEpisodeSubtitles';

describe('useEpisodeSubtitles', () => {
  beforeEach(() => {
    resetEpisodeSubtitlesCacheForTest();
    mockCacheGet.mockReset().mockResolvedValue(null);
    mockCacheSet.mockReset().mockResolvedValue(undefined);
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('多集剧集仅请求一次 search_episodes，切集直接本地匹配对应小标题', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({
        animes: [
          {
            animeId: '1',
            animeTitle: '庆余年 (2019)',
            episodes: [
              { episodeId: '101', episodeTitle: '第1集 范闲初入京都' },
              { episodeId: '102', episodeTitle: '第2集 鸡腿姑娘' },
            ],
          },
        ],
      }),
    });

    const { result, rerender } = renderHook(
      ({ episodeIndex, localEpisodeTitle }) =>
        useEpisodeSubtitles({
          videoTitle: '庆余年',
          videoYear: '2019',
          currentEpisodeIndex: episodeIndex,
          totalEpisodes: 46,
          localEpisodeTitle,
          enabled: true,
        }),
      {
        initialProps: { episodeIndex: 0, localEpisodeTitle: '第01集' },
      },
    );

    await waitFor(() => {
      expect(result.current.episodeSubtitle).toBe('范闲初入京都');
    });

    rerender({ episodeIndex: 1, localEpisodeTitle: '第02集' });

    expect(result.current.episodeSubtitle).toBe('鸡腿姑娘');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/danmaku?action=search_episodes&anime=%E5%BA%86%E4%BD%99%E5%B9%B4',
    );
  });

  test('单集影片不发起请求，本地纯集名不重复返回', () => {
    const { result } = renderHook(() =>
      useEpisodeSubtitles({
        videoTitle: '流浪地球',
        videoYear: '2019',
        currentEpisodeIndex: 0,
        totalEpisodes: 1,
        localEpisodeTitle: 'HD',
        enabled: true,
      }),
    );

    expect(global.fetch).not.toHaveBeenCalled();
    expect(result.current.episodeSubtitle).toBe('HD');
  });

  test('弹幕服务未配置（503）时静默回退本地有效集名', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 503,
    });

    const { result } = renderHook(() =>
      useEpisodeSubtitles({
        videoTitle: '测试番剧',
        videoYear: '2025',
        currentEpisodeIndex: 0,
        totalEpisodes: 12,
        localEpisodeTitle: '第1集 入学篇',
        enabled: true,
      }),
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
    expect(result.current.episodeSubtitle).toBe('入学篇');
  });
});
