import type { AdminConfig } from '@/lib/admin.types';

export interface SiteConfigFormState {
  SiteName: string;
  Announcement: string;
  SearchDownstreamMaxPage: number;
  SiteInterfaceCacheTime: number;
  DoubanProxyType: string;
  DoubanProxy: string;
  DoubanImageProxyType: string;
  DoubanImageProxy: string;
  DisableYellowFilter: boolean;
  FluidSearch: boolean;
  TMDBApiKey?: string;
  TMDBLanguage?: string;
  EnableTMDBActorSearch?: boolean;
}

export interface SelectOption {
  value: string;
  label: string;
}

export const DOUBAN_DATA_SOURCE_OPTIONS: SelectOption[] = [
  { value: 'direct', label: '直连（服务器直接请求豆瓣）' },
  { value: 'cors-proxy-zwei', label: 'Cors Proxy By Zwei' },
  {
    value: 'cmliussss-cdn-tencent',
    label: '豆瓣 CDN By CMLiussss（腾讯云）',
  },
  { value: 'cmliussss-cdn-ali', label: '豆瓣 CDN By CMLiussss（阿里云）' },
  { value: 'custom', label: '自定义代理' },
];

export const DOUBAN_IMAGE_PROXY_OPTIONS: SelectOption[] = [
  { value: 'direct', label: '直连（浏览器直接请求豆瓣）' },
  { value: 'server', label: '服务器代理（由服务器代理请求豆瓣）' },
  { value: 'img3', label: '豆瓣官方精品 CDN（阿里云）' },
  {
    value: 'cmliussss-cdn-tencent',
    label: '豆瓣 CDN By CMLiussss（腾讯云）',
  },
  { value: 'cmliussss-cdn-ali', label: '豆瓣 CDN By CMLiussss（阿里云）' },
  { value: 'custom', label: '自定义代理' },
];

export function normalizeSiteConfig(
  raw?: Partial<AdminConfig['SiteConfig']>,
): SiteConfigFormState {
  if (!raw) {
    return {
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
    };
  }
  return {
    SiteName: raw.SiteName ?? '',
    Announcement: raw.Announcement ?? '',
    SearchDownstreamMaxPage: raw.SearchDownstreamMaxPage ?? 1,
    SiteInterfaceCacheTime: raw.SiteInterfaceCacheTime ?? 7200,
    DoubanProxyType: raw.DoubanProxyType || 'direct',
    DoubanProxy: raw.DoubanProxy || '',
    DoubanImageProxyType: raw.DoubanImageProxyType || 'direct',
    DoubanImageProxy: raw.DoubanImageProxy || '',
    DisableYellowFilter: raw.DisableYellowFilter || false,
    FluidSearch: raw.FluidSearch ?? true,
    TMDBApiKey: raw.TMDBApiKey || '',
    TMDBLanguage: raw.TMDBLanguage || 'zh-CN',
    EnableTMDBActorSearch: raw.EnableTMDBActorSearch || false,
  };
}

export function getDoubanProxyThanksInfo(proxyType: string): string | null {
  switch (proxyType) {
    case 'cors-proxy-zwei':
      return '感谢 @Zwei 提供豆瓣代理服务';
    case 'cmliussss-cdn-tencent':
    case 'cmliussss-cdn-ali':
      return '感谢 @CMLiussss 提供豆瓣 CDN 支持';
    default:
      return null;
  }
}

/** 钳制数字字段为合法正整数，防止清空输入框后提交 0 或 NaN */
export function sanitizeSiteConfigPayload(
  settings: SiteConfigFormState,
): SiteConfigFormState {
  const maxPage =
    Number.isFinite(settings.SearchDownstreamMaxPage) &&
    settings.SearchDownstreamMaxPage >= 1
      ? Math.floor(settings.SearchDownstreamMaxPage)
      : 1;
  const cacheTime =
    Number.isFinite(settings.SiteInterfaceCacheTime) &&
    settings.SiteInterfaceCacheTime >= 1
      ? Math.floor(settings.SiteInterfaceCacheTime)
      : 7200;

  return {
    ...settings,
    SiteName: settings.SiteName.trim(),
    DoubanProxy: settings.DoubanProxy.trim(),
    DoubanImageProxy: settings.DoubanImageProxy.trim(),
    TMDBApiKey: (settings.TMDBApiKey ?? '').trim(),
    SearchDownstreamMaxPage: maxPage,
    SiteInterfaceCacheTime: cacheTime,
  };
}
