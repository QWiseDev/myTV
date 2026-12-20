/** @jest-environment node */

import {
  buildMatchFileName,
  clearKlmSearchCache,
  searchKlmEpisodesCached,
} from './klm';

describe('danmu klm helpers', () => {
  beforeEach(() => {
    clearKlmSearchCache();
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('buildMatchFileName', () => {
    test('剧集生成标准媒体库命名（含年份、季号与特别篇 S00）', () => {
      expect(
        buildMatchFileName({ title: '庆余年', year: '2019', episode: '1' }),
      ).toBe('庆余年 (2019) - S01E01');

      expect(
        buildMatchFileName({
          title: '庆余年 第二季',
          year: '2024',
          episode: '12',
        }),
      ).toBe('庆余年 (2024) - S02E12');

      expect(
        buildMatchFileName({
          title: '灵笼',
          year: '2021',
          episode: '1',
          localEpisodeTitle: '特别篇01',
        }),
      ).toBe('灵笼 (2021) - S00E01');

      expect(buildMatchFileName({ title: '后会友期', episode: '10' })).toBe(
        '后会友期 - S01E10',
      );
    });

    test('单集电影不拼接集号，避免误按电视剧匹配', () => {
      expect(
        buildMatchFileName({
          title: '流浪地球',
          year: '2019',
          episode: '1',
          isMovie: true,
        }),
      ).toBe('流浪地球 (2019)');

      expect(
        buildMatchFileName({
          title: '流浪地球',
          isMovie: true,
        }),
      ).toBe('流浪地球');
    });
  });

  describe('searchKlmEpisodesCached', () => {
    test('同片并发与重复查询共享缓存，仅请求一次上游', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          animes: [
            {
              animeId: 1,
              animeTitle: '庆余年 (2019)',
              episodes: [{ episodeId: 101, episodeTitle: '第1集 范闲' }],
            },
          ],
        }),
      });

      const [first, second] = await Promise.all([
        searchKlmEpisodesCached('https://danmu.example', '庆余年'),
        searchKlmEpisodesCached('https://danmu.example', '庆余年'),
      ]);
      const third = await searchKlmEpisodesCached(
        'https://danmu.example',
        '庆余年',
      );

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(first?.animes?.[0]?.animeTitle).toBe('庆余年 (2019)');
      expect(second).toEqual(first);
      expect(third).toEqual(first);
    });
  });
});
