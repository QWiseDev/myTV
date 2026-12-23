/** @jest-environment node */

import {
  applyTvboxMode,
  buildTvboxBaseConfig,
  buildTvboxLives,
  buildTvboxSites,
  detectTvboxApiType,
  resolveFinalSpiderUrl,
} from './builder';
import { DEFAULT_TVBOX_CATEGORIES } from './constants';

describe('tvbox builder helpers', () => {
  test('detectTvboxApiType 正确区分 CSP、XML 与 JSON 源', () => {
    expect(detectTvboxApiType('csp_Douban')).toBe(3);
    expect(
      detectTvboxApiType('https://example.com/api.php/provide/vod/at/xml'),
    ).toBe(0);
    expect(detectTvboxApiType('https://example.com/api.php/provide/vod/')).toBe(
      1,
    );
  });

  test('buildTvboxSites 忽略 ext、提取全局 jar 并复用缓存分类', () => {
    const rawSources = [
      {
        key: 's1',
        name: '源一',
        api: 'https://example.com/api.php/provide/vod/',
        detail: JSON.stringify({
          jar: 'https://cdn.example.com/custom.jar',
          ext: 'https://example.com/home',
        }),
        from: 'custom' as const,
      },
      {
        key: 's2',
        name: '源二',
        api: 'csp_Local',
        from: 'custom' as const,
      },
    ];
    const cachedCategories = new Map([
      [
        's1',
        { categories: [{ type_name: '动作片' }, { type_name: '科幻片' }] },
      ],
    ]);

    const { sites, globalSpiderJar } = buildTvboxSites(
      rawSources,
      cachedCategories,
    );

    expect(globalSpiderJar).toBe('https://cdn.example.com/custom.jar');
    expect(sites[0].ext).toBe('');
    expect(sites[0].jar).toBe('https://cdn.example.com/custom.jar');
    expect(sites[0].categories).toEqual(['动作片', '科幻片']);
    expect(sites[1].type).toBe(3);
    expect(sites[1].categories).toEqual(DEFAULT_TVBOX_CATEGORIES);
  });

  test('buildTvboxLives 单源直出、多源聚合且按需附带 token', () => {
    expect(
      buildTvboxLives(
        [
          {
            key: 'l1',
            name: '直播1',
            url: 'https://a.test/live.m3u',
            from: 'custom',
          },
        ],
        'https://tv.test',
        true,
        'secret',
      ),
    ).toEqual([
      {
        name: '直播1',
        type: 0,
        url: 'https://a.test/live.m3u',
        epg: '',
        logo: '',
      },
    ]);

    expect(
      buildTvboxLives(
        [
          {
            key: 'l1',
            name: '直播1',
            url: 'https://a.test/1.m3u',
            epg: 'https://a.test/epg.xml',
            from: 'custom',
          },
          {
            key: 'l2',
            name: '直播2',
            url: 'https://a.test/2.m3u',
            from: 'custom',
          },
        ],
        'https://tv.test',
        true,
        'a+b',
      ),
    ).toEqual([
      {
        name: '卡拉米聚合直播',
        type: 0,
        url: 'https://tv.test/api/live/merged?token=a%2Bb',
        epg: 'https://a.test/epg.xml',
        logo: '',
      },
    ]);
  });

  test('resolveFinalSpiderUrl 拒绝私网自定义 jar 并正确回退本地代理', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const okJar = {
        success: true,
        source: 'https://cdn.example.com/spider.jar',
        md5: 'abc123',
        cached: true,
        size: 1024,
        tried: 1,
      };
      expect(
        resolveFinalSpiderUrl(
          okJar,
          'https://tv.test',
          'http://127.0.0.1/evil.jar',
        ),
      ).toBe('https://cdn.example.com/spider.jar;md5;abc123');

      const fallbackJar = {
        ...okJar,
        success: false,
        source: 'fallback',
      };
      expect(resolveFinalSpiderUrl(fallbackJar, 'https://tv.test', '')).toBe(
        'https://tv.test/api/proxy/spider.jar;md5;abc123',
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('applyTvboxMode 正确生成 safe 与 fast 模式配置', () => {
    const base = buildTvboxBaseConfig({
      baseUrl: 'https://tv.test',
      sites: [
        {
          key: 's1',
          name: '源一',
          type: 1,
          api: 'https://a.test/api',
          timeout: 10000,
          retry: 2,
        },
      ],
      lives: [],
      finalSpiderUrl: 'https://cdn.example.com/spider.jar;md5;abc',
      jarInfo: {
        success: true,
        source: 'https://cdn.example.com/spider.jar',
        md5: 'abc',
        cached: true,
        size: 100,
        tried: 1,
      },
    });

    const safe = applyTvboxMode(base, 'safe', 'https://tv.test');
    expect(safe.parses).toEqual([
      { name: '默认解析', type: 0, url: 'https://tv.test/api/parse?url=' },
    ]);
    expect(safe.ads).toBeUndefined();

    const fast = applyTvboxMode(base, 'fast', 'https://tv.test');
    expect(fast.sites[0].timeout).toBeUndefined();
    expect(fast.sites[0].retry).toBeUndefined();
    expect(fast.maxHomeVideoContent).toBe('15');
  });
});
