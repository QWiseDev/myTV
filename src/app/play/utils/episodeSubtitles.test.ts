import {
  type DanmuSearchAnimeGroup,
  extractCleanEpisodeSubtitle,
  matchEpisodeTitleFromDanmuAnimes,
  resolvePlayerEpisodeSubtitle,
} from './episodeSubtitles';

describe('episodeSubtitles', () => {
  describe('extractCleanEpisodeSubtitle', () => {
    test('剥离平台标签、重复剧名和集数前缀，保留每集小标题', () => {
      expect(
        extractCleanEpisodeSubtitle('【iqiyi】第1集 范闲初入京都', {
          videoTitle: '庆余年',
          episodeNumber: 1,
        }),
      ).toBe('范闲初入京都');

      expect(
        extractCleanEpisodeSubtitle('庆余年 第02集：鸡腿姑娘', {
          videoTitle: '庆余年',
          episodeNumber: 2,
        }),
      ).toBe('鸡腿姑娘');

      expect(
        extractCleanEpisodeSubtitle('[qq] EP03 - 朝堂风波', {
          videoTitle: '庆余年',
          episodeNumber: 3,
        }),
      ).toBe('朝堂风波');

      expect(
        extractCleanEpisodeSubtitle(
          '【imgo】 第1期：再见朋友！出发前采 2026-10-22期',
          { videoTitle: '再见爱人', episodeNumber: 1 },
        ),
      ).toBe('再见朋友！出发前采 2026-10-22期');
    });

    test('纯集数或无意义重复标题返回空字符串', () => {
      expect(extractCleanEpisodeSubtitle('第1集')).toBe('');
      expect(extractCleanEpisodeSubtitle('第01集')).toBe('');
      expect(extractCleanEpisodeSubtitle('EP05')).toBe('');
      expect(extractCleanEpisodeSubtitle('05', { episodeNumber: 5 })).toBe('');
      expect(extractCleanEpisodeSubtitle('【腾讯】第12集')).toBe('');
      expect(
        extractCleanEpisodeSubtitle('庆余年', { videoTitle: '庆余年' }),
      ).toBe('');
    });

    test('保留 8 位日期期号等有效集名信息', () => {
      expect(extractCleanEpisodeSubtitle('第20261022期沉浸版')).toBe(
        '第20261022期沉浸版',
      );
      expect(extractCleanEpisodeSubtitle('入学篇')).toBe('入学篇');
    });
  });

  describe('matchEpisodeTitleFromDanmuAnimes', () => {
    const sampleAnimes: DanmuSearchAnimeGroup[] = [
      {
        animeId: '1',
        animeTitle: '庆余年 (2019)',
        episodes: [
          { episodeId: '101', episodeTitle: '第1集' },
          { episodeId: '102', episodeTitle: '第2集' },
        ],
      },
      {
        animeId: '2',
        animeTitle: '【爱奇艺】庆余年 (2019)',
        episodes: [
          { episodeId: '201', episodeTitle: '第1集 范闲初入京都' },
          { episodeId: '202', episodeTitle: '第2集 鸡腿姑娘' },
        ],
      },
      {
        animeId: '3',
        animeTitle: '庆余年第二季 (2024)',
        episodes: [
          { episodeId: '301', episodeTitle: '第1集 假死归来' },
          { episodeId: '302', episodeTitle: '第2集 抱月楼风波' },
        ],
      },
      {
        animeId: '4',
        animeTitle: '毫不相干的电视剧 (2019)',
        episodes: [{ episodeId: '401', episodeTitle: '第1集 误入歧途' }],
      },
    ];

    test('同剧多平台源优先选择带小标题的条目，并按年份区分季数', () => {
      expect(
        matchEpisodeTitleFromDanmuAnimes(sampleAnimes, {
          videoTitle: '庆余年',
          videoYear: '2019',
          episodeIndex: 0,
          localEpisodeTitle: '第01集',
        }),
      ).toBe('范闲初入京都');

      expect(
        matchEpisodeTitleFromDanmuAnimes(sampleAnimes, {
          videoTitle: '庆余年',
          videoYear: '2019',
          episodeIndex: 1,
          localEpisodeTitle: '第02集',
        }),
      ).toBe('鸡腿姑娘');

      expect(
        matchEpisodeTitleFromDanmuAnimes(sampleAnimes, {
          videoTitle: '庆余年第二季',
          videoYear: '2024',
          episodeIndex: 1,
          localEpisodeTitle: '第02集',
        }),
      ).toBe('抱月楼风波');
    });

    test('适配线上 danmu_api 真实格式（【qq】 庆余年第二季 第1集 xxx 与 from tencent）且不跨季串台', () => {
      const liveAnimes: DanmuSearchAnimeGroup[] = [
        {
          animeId: '2125916',
          animeTitle: '庆余年 第二季(2024)【国产剧】from tencent',
          episodes: [
            {
              episodeId: '1797158571779',
              episodeTitle: '【qq】 庆余年第二季 第1集 范闲死讯传遍全城',
            },
          ],
        },
        {
          animeId: '3484607',
          animeTitle: '庆余年 第一季(2019)【国产剧】from tencent',
          episodes: [
            {
              episodeId: '1797158571816',
              episodeTitle:
                '【qq】 庆余年 第1集 小范闲身世不凡，开局就有俩“爹”',
            },
          ],
        },
      ];

      expect(
        matchEpisodeTitleFromDanmuAnimes(liveAnimes, {
          videoTitle: '庆余年 第二季',
          episodeIndex: 0,
          localEpisodeTitle: '第01集',
        }),
      ).toBe('范闲死讯传遍全城');

      expect(
        matchEpisodeTitleFromDanmuAnimes(liveAnimes, {
          videoTitle: '庆余年2',
          episodeIndex: 0,
          localEpisodeTitle: '第01集',
        }),
      ).toBe('范闲死讯传遍全城');

      expect(
        matchEpisodeTitleFromDanmuAnimes(liveAnimes, {
          videoTitle: '庆余年 第一季',
          episodeIndex: 0,
          localEpisodeTitle: '第01集',
        }),
      ).toBe('小范闲身世不凡，开局就有俩“爹”');
    });

    test('无对应集或剧名无关时不张冠李戴', () => {
      expect(
        matchEpisodeTitleFromDanmuAnimes(sampleAnimes, {
          videoTitle: '庆余年',
          videoYear: '2019',
          episodeIndex: 9,
          localEpisodeTitle: '第10集',
        }),
      ).toBe('');

      expect(
        matchEpisodeTitleFromDanmuAnimes(
          [
            {
              animeId: '4',
              animeTitle: '毫不相干的电视剧 (2019)',
              episodes: [{ episodeId: '401', episodeTitle: '第1集 误入歧途' }],
            },
          ],
          {
            videoTitle: '庆余年',
            videoYear: '2019',
            episodeIndex: 0,
          },
        ),
      ).toBe('');
    });

    test('综艺按日期和版式对齐小标题', () => {
      const varietyAnimes: DanmuSearchAnimeGroup[] = [
        {
          animeTitle: '再见爱人 (2026)',
          episodes: [
            {
              episodeId: '1',
              episodeTitle: '【imgo】 第1期：再见朋友！出发前采 2026-10-22期',
            },
            {
              episodeId: '2',
              episodeTitle: '【imgo】 第1期沉浸版：四组旧友破冰 2026-10-22期',
            },
          ],
        },
      ];

      expect(
        matchEpisodeTitleFromDanmuAnimes(varietyAnimes, {
          videoTitle: '再见爱人',
          videoYear: '2026',
          episodeIndex: 0,
          localEpisodeTitle: '第20261022期',
        }),
      ).toBe('再见朋友！出发前采 2026-10-22期');

      expect(
        matchEpisodeTitleFromDanmuAnimes(varietyAnimes, {
          videoTitle: '再见爱人',
          videoYear: '2026',
          episodeIndex: 1,
          localEpisodeTitle: '第20261022期沉浸版',
          variantEpisode: 1,
        }),
      ).toBe('沉浸版：四组旧友破冰 2026-10-22期');
    });
  });

  describe('resolvePlayerEpisodeSubtitle', () => {
    test('优先使用弹幕小标题，缺失时回退清洗后的本地集名', () => {
      expect(
        resolvePlayerEpisodeSubtitle({
          videoTitle: '庆余年',
          episodeIndex: 0,
          localEpisodeName: '第01集',
          danmuEpisodeSubtitle: '范闲初入京都',
        }),
      ).toBe('范闲初入京都');

      expect(
        resolvePlayerEpisodeSubtitle({
          videoTitle: '庆余年',
          episodeIndex: 0,
          localEpisodeName: '第01集',
          danmuEpisodeSubtitle: '',
        }),
      ).toBe('');

      expect(
        resolvePlayerEpisodeSubtitle({
          videoTitle: '某番剧',
          episodeIndex: 0,
          localEpisodeName: '入学篇',
          danmuEpisodeSubtitle: '',
        }),
      ).toBe('入学篇');
    });
  });
});
