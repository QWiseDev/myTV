import {
  getDoubanProxyThanksInfo,
  normalizeSiteConfig,
  sanitizeSiteConfigPayload,
} from './siteConfigUtils';

describe('siteConfigUtils', () => {
  test('normalizeSiteConfig fills defaults for missing config', () => {
    expect(normalizeSiteConfig(undefined)).toEqual({
      SiteName: '',
      Announcement: '',
      SearchDownstreamMaxPage: 1,
      SiteInterfaceCacheTime: 7200,
      DoubanProxyType: 'direct',
      DoubanProxy: '',
      DoubanImageProxyType: 'direct',
      DoubanImageProxy: '',
      DisableYellowFilter: false,
      FluidSearch: true,
      TMDBApiKey: '',
      TMDBLanguage: 'zh-CN',
      EnableTMDBActorSearch: false,
    });
  });

  test('getDoubanProxyThanksInfo returns credits only for community proxies', () => {
    expect(getDoubanProxyThanksInfo('cors-proxy-zwei')).toContain('@Zwei');
    expect(getDoubanProxyThanksInfo('cmliussss-cdn-tencent')).toContain(
      '@CMLiussss',
    );
    expect(getDoubanProxyThanksInfo('direct')).toBeNull();
  });

  test('sanitizeSiteConfigPayload clamps invalid numeric values and trims strings', () => {
    const sanitized = sanitizeSiteConfigPayload({
      SiteName: '  MyTV  ',
      Announcement: '公告',
      SearchDownstreamMaxPage: Number.NaN,
      SiteInterfaceCacheTime: 0,
      DoubanProxyType: 'custom',
      DoubanProxy: '  https://proxy.example/  ',
      DoubanImageProxyType: 'direct',
      DoubanImageProxy: '   ',
      DisableYellowFilter: false,
      FluidSearch: true,
      TMDBApiKey: '  secret-key  ',
      TMDBLanguage: 'zh-CN',
      EnableTMDBActorSearch: true,
    });

    expect(sanitized.SiteName).toBe('MyTV');
    expect(sanitized.SearchDownstreamMaxPage).toBe(1);
    expect(sanitized.SiteInterfaceCacheTime).toBe(7200);
    expect(sanitized.DoubanProxy).toBe('https://proxy.example/');
    expect(sanitized.DoubanImageProxy).toBe('');
    expect(sanitized.TMDBApiKey).toBe('secret-key');
  });
});
