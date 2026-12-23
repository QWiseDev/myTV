import type { AdminConfig } from '@/lib/admin.types';
import { isPrivateOrReservedIp } from '@/lib/url-safety';

import {
  DEFAULT_TVBOX_ADS,
  DEFAULT_TVBOX_CATEGORIES,
  DEFAULT_TVBOX_DOH,
  DEFAULT_TVBOX_FLAGS,
  DEFAULT_TVBOX_IJK,
  type TVBoxConfig,
  type TVBoxSource,
  YINGSHICANG_FLAGS,
  YINGSHICANG_PARSES,
  YINGSHICANG_RULES,
} from './constants';

type SourceConfigItem = AdminConfig['SourceConfig'][number];
type LiveConfigItem = NonNullable<AdminConfig['LiveConfig']>[number];

interface CachedCategoryRecord {
  categories?: Array<{ type_name?: string }>;
}

interface SpiderJarSummary {
  success: boolean;
  source: string;
  md5: string;
  cached: boolean;
  size: number;
  tried: number;
}

function isPrivateHost(host: string): boolean {
  if (!host) return true;
  const cleaned = host.trim().split(':')[0];
  return (
    cleaned.toLowerCase() === 'localhost' || isPrivateOrReservedIp(cleaned)
  );
}

/**
 * 智能 API 类型检测（参考 DecoTV 优化）
 * 0: MacCMS XML格式
 * 1: MacCMS JSON格式
 * 3: CSP源 (Custom Spider Plugin)
 */
export function detectTvboxApiType(api: string): number {
  const url = api.toLowerCase().trim();

  if (url.startsWith('csp_')) return 3;

  if (
    url.includes('.xml') ||
    url.includes('xml.php') ||
    url.includes('api.php/provide/vod/at/xml') ||
    url.includes('provide/vod/at/xml') ||
    (url.includes('maccms') && url.includes('xml'))
  ) {
    return 0;
  }

  if (
    url.includes('.json') ||
    url.includes('json.php') ||
    url.includes('api.php/provide/vod') ||
    url.includes('provide/vod') ||
    url.includes('api.php') ||
    url.includes('maccms') ||
    url.includes('/api/') ||
    url.match(/\/provide.*vod/) ||
    url.match(/\/api.*vod/)
  ) {
    return 1;
  }

  return 1;
}

export function buildTvboxSites(
  enabledSources: SourceConfigItem[],
  cachedCategoriesMap: Map<string, CachedCategoryRecord>,
): { sites: TVBoxSource[]; globalSpiderJar: string } {
  let globalSpiderJar = '';

  const sites: TVBoxSource[] = enabledSources.map((rawSource) => {
    // 浅拷贝源对象，避免后续 obj.api 覆盖污染共享缓存
    const source = { ...rawSource };
    let type =
      source.api && typeof source.api === 'string'
        ? detectTvboxApiType(source.api)
        : 1;

    // 解析 detail 字段：支持 JSON 扩展配置（CSP源、自定义jar等）
    const detail = (source.detail || '').trim();
    const siteExt = ''; // 强制为空，忽略配置中的 ext
    let siteJar: string | undefined;

    if (detail) {
      try {
        const obj = JSON.parse(detail);
        if (obj) {
          if (obj.type !== undefined) type = obj.type;
          if (obj.api) source.api = obj.api;
          // 强制忽略 ext 字段：很多源的 ext 是网站首页 URL，会导致 TVBox 解析无数据
          if (obj.jar) {
            siteJar = obj.jar;
            if (!globalSpiderJar) globalSpiderJar = obj.jar;
          }
        }
      } catch {
        // 非 JSON 时也不作为 ext 字符串
      }
    }

    if (
      typeof source.api === 'string' &&
      source.api.toLowerCase().startsWith('csp_')
    ) {
      type = 3;
    }

    let siteHeader: Record<string, string> = {};
    let siteTimeout = 10000;
    let siteRetry = 2;

    if (type === 0 || type === 1) {
      siteHeader = {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 11; SM-G973F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Mobile Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Cache-Control': 'no-cache',
        Connection: 'close',
      };
      siteTimeout = 10000;
      siteRetry = 2;
    } else if (type === 3) {
      siteHeader = {
        'User-Agent': 'okhttp/3.15',
        Accept: '*/*',
        Connection: 'close',
      };
      siteTimeout = 15000;
      siteRetry = 1;
    }

    // 源站分类严格复用定时任务生产的 Redis 聚合缓存（绝不回源）；
    // 未命中或无有效分类能力时回退默认分类
    const cachedNames = (cachedCategoriesMap.get(source.key)?.categories ?? [])
      .map((cat) => cat.type_name?.trim() || '')
      .filter(Boolean);
    const categories =
      cachedNames.length > 0 ? cachedNames : DEFAULT_TVBOX_CATEGORIES;

    return {
      key: source.key || source.name,
      name: source.name,
      type,
      api: source.api,
      searchable: 1,
      quickSearch: 1,
      filterable: 1,
      changeable: 1,
      ext: siteExt || '',
      ...(siteJar && { jar: siteJar }),
      playerUrl: '',
      hide: 0,
      categories,
      header: siteHeader,
      timeout: siteTimeout,
      retry: siteRetry,
    };
  });

  return { sites, globalSpiderJar };
}

export function buildTvboxLives(
  liveConfigs: LiveConfigItem[] | undefined,
  baseUrl: string,
  enableAuth: boolean,
  token: string | null,
): NonNullable<TVBoxConfig['lives']> {
  const enabledLives = (liveConfigs || []).filter((live) => !live.disabled);
  if (enabledLives.length === 0) return [];

  if (enabledLives.length === 1) {
    return enabledLives.map((live) => ({
      name: live.name,
      type: 0,
      url: live.url,
      epg: live.epg || '',
      logo: '',
    }));
  }

  const mergedUrl =
    enableAuth && token
      ? `${baseUrl}/api/live/merged?token=${encodeURIComponent(token)}`
      : `${baseUrl}/api/live/merged`;
  return [
    {
      name: '卡拉米聚合直播',
      type: 0,
      url: mergedUrl,
      epg: enabledLives.find((live) => live.epg)?.epg || '',
      logo: '',
    },
  ];
}

export function resolveFinalSpiderUrl(
  jarInfo: SpiderJarSummary,
  baseUrl: string,
  globalSpiderJar: string,
): string {
  let finalSpiderUrl: string;

  if (jarInfo.success && jarInfo.source !== 'fallback') {
    finalSpiderUrl = `${jarInfo.source};md5;${jarInfo.md5}`;
  } else {
    finalSpiderUrl = `${baseUrl}/api/proxy/spider.jar;md5;${jarInfo.md5}`;
    console.warn(
      `[Spider] 远程 jar 获取失败，使用本地代理: ${finalSpiderUrl.split(';')[0]}`,
    );
  }

  if (globalSpiderJar) {
    try {
      const jarUrl = new URL(globalSpiderJar.split(';')[0]);
      if (!isPrivateHost(jarUrl.hostname)) {
        finalSpiderUrl = globalSpiderJar;
      } else {
        console.warn('[Spider] 用户配置的jar是私网地址，使用自动选择结果');
      }
    } catch {
      console.warn('[Spider] 用户配置的jar解析失败，使用自动选择结果');
    }
  }

  return finalSpiderUrl;
}

export function buildTvboxBaseConfig(params: {
  baseUrl: string;
  sites: TVBoxSource[];
  lives: NonNullable<TVBoxConfig['lives']>;
  finalSpiderUrl: string;
  jarInfo: SpiderJarSummary;
}): TVBoxConfig {
  const { baseUrl, sites, lives, finalSpiderUrl, jarInfo } = params;
  return {
    spider: finalSpiderUrl,
    spider_url: jarInfo.source,
    spider_md5: jarInfo.md5,
    spider_cached: jarInfo.cached,
    spider_real_size: jarInfo.size,
    spider_tried: jarInfo.tried,
    spider_success: jarInfo.success,
    wallpaper: `${baseUrl}/logo.svg`,
    sites,
    parses: [
      { name: 'Json并发', type: 2, url: 'Parallel' },
      { name: 'Json轮询', type: 2, url: 'Sequence' },
      {
        name: '卡拉米内置解析',
        type: 1,
        url: `${baseUrl}/api/parse?url=`,
        ext: {
          flag: [
            'qiyi',
            'qq',
            'letv',
            'sohu',
            'youku',
            'mgtv',
            'bilibili',
            'wasu',
            'xigua',
            '1905',
          ],
        },
      },
    ],
    flags: DEFAULT_TVBOX_FLAGS,
    ijk: DEFAULT_TVBOX_IJK,
    lives,
    ads: DEFAULT_TVBOX_ADS,
    doh: DEFAULT_TVBOX_DOH,
  };
}

export function applyTvboxMode(
  tvboxConfig: TVBoxConfig,
  mode: string,
  baseUrl: string,
): TVBoxConfig {
  if (mode === 'safe' || mode === 'min') {
    return {
      spider: tvboxConfig.spider,
      sites: tvboxConfig.sites,
      lives: tvboxConfig.lives,
      parses: [{ name: '默认解析', type: 0, url: `${baseUrl}/api/parse?url=` }],
    };
  }

  if (mode === 'fast' || mode === 'optimize') {
    return {
      spider: tvboxConfig.spider,
      sites: tvboxConfig.sites.map((site) => {
        const fastSite: TVBoxSource = { ...site };
        delete fastSite.timeout;
        delete fastSite.retry;
        fastSite.header =
          fastSite.type === 3
            ? { 'User-Agent': 'okhttp/3.15' }
            : {
                'User-Agent':
                  'Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36',
                Connection: 'close',
              };
        fastSite.searchable = 1;
        fastSite.quickSearch = 1;
        fastSite.filterable = 1;
        fastSite.changeable = 1;
        return fastSite;
      }),
      lives: tvboxConfig.lives,
      parses: [
        {
          name: '极速解析',
          type: 0,
          url: 'https://jx.xmflv.com/?url=',
          ext: { flag: ['all'] },
        },
        { name: 'Json并发', type: 2, url: 'Parallel' },
      ],
      flags: ['youku', 'qq', 'iqiyi', 'qiyi', 'letv', 'sohu', 'mgtv'],
      wallpaper: '',
      maxHomeVideoContent: '15',
    };
  }

  if (mode === 'yingshicang') {
    return {
      spider: tvboxConfig.spider,
      spider_url: tvboxConfig.spider_url,
      spider_md5: tvboxConfig.spider_md5,
      spider_cached: tvboxConfig.spider_cached,
      spider_real_size: tvboxConfig.spider_real_size,
      spider_tried: tvboxConfig.spider_tried,
      spider_success: tvboxConfig.spider_success,
      wallpaper: 'https://picsum.photos/1920/1080/?blur=1',
      sites: tvboxConfig.sites,
      lives: tvboxConfig.lives,
      parses: YINGSHICANG_PARSES,
      flags: YINGSHICANG_FLAGS,
      rules: YINGSHICANG_RULES,
      maxHomeVideoContent: '20',
    };
  }

  return tvboxConfig;
}
