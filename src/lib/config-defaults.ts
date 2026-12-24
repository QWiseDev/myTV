/* eslint-disable @typescript-eslint/no-explicit-any */

import { db } from '@/lib/db';

import { AdminConfig } from './admin.types';

export interface ApiSite {
  key: string;
  api: string;
  name: string;
  detail?: string;
}

export interface LiveCfg {
  name: string;
  url: string;
  ua?: string;
  epg?: string; // 节目单
}

interface ConfigFileStruct {
  cache_time?: number;
  api_site?: {
    [key: string]: ApiSite;
  };
  custom_category?: {
    name?: string;
    type: 'movie' | 'tv';
    query: string;
  }[];
  lives?: {
    [key: string]: LiveCfg;
  };
}

/**
 * 内置成人源：仅供黄果模块（登录用户可见）使用。
 * 随 refineConfig 幂等合并进 SourceConfig，from 为 'config'（可禁用、不可删除）；
 * 全局搜索/换源/默认片源库均不包含，具体过滤见 getAvailableApiSites / getAdultApiSites。
 */
export const BUILT_IN_ADULT_SOURCES: {
  key: string;
  name: string;
  api: string;
  detail?: string;
}[] = [
  {
    key: 'jp98.vip',
    name: '黄果',
    api: 'https://jp98.vip/api.php/provide/vod/',
  },
];

// 从配置文件补充管理员配置
export function refineConfig(adminConfig: AdminConfig): AdminConfig {
  let fileConfig: ConfigFileStruct;
  try {
    fileConfig = JSON.parse(adminConfig.ConfigFile) as ConfigFileStruct;
  } catch {
    fileConfig = {} as ConfigFileStruct;
  }

  // 合并文件中的源信息（内置成人源与文件源一同合并，保证黄果模块始终可用）
  const builtInAdultKeys = new Set(BUILT_IN_ADULT_SOURCES.map((s) => s.key));
  const apiSitesFromFile: [string, ApiSite][] = [
    ...Object.entries(fileConfig.api_site || []),
    ...BUILT_IN_ADULT_SOURCES.map(
      (s) =>
        [s.key, { key: s.key, name: s.name, api: s.api, detail: s.detail }] as [
          string,
          ApiSite,
        ],
    ),
  ];
  const currentApiSites = new Map(
    (adminConfig.SourceConfig || []).map((s) => [s.key, s]),
  );

  apiSitesFromFile.forEach(([key, site]) => {
    const existingSource = currentApiSites.get(key);
    if (existingSource) {
      // 如果已存在，只覆盖 name、api、detail 和 from
      existingSource.name = site.name;
      existingSource.api = site.api;
      existingSource.detail = site.detail;
      existingSource.from = 'config';
      if (builtInAdultKeys.has(key)) {
        existingSource.adult = true;
      }
    } else {
      // 如果不存在，创建新条目
      currentApiSites.set(key, {
        key,
        name: site.name,
        api: site.api,
        detail: site.detail,
        from: 'config',
        disabled: false,
        ...(builtInAdultKeys.has(key) ? { adult: true } : {}),
      });
    }
  });

  // 检查现有源是否在 fileConfig.api_site 中，如果不在则标记为 custom
  const apiSitesFromFileKey = new Set(apiSitesFromFile.map(([key]) => key));
  currentApiSites.forEach((source) => {
    if (!apiSitesFromFileKey.has(source.key)) {
      source.from = 'custom';
    }
  });

  adminConfig.SourceConfig = Array.from(currentApiSites.values());

  // 覆盖 CustomCategories
  const customCategoriesFromFile = fileConfig.custom_category || [];
  const currentCustomCategories = new Map(
    (adminConfig.CustomCategories || []).map((c) => [c.query + c.type, c]),
  );

  customCategoriesFromFile.forEach((category) => {
    const key = category.query + category.type;
    const existedCategory = currentCustomCategories.get(key);
    if (existedCategory) {
      existedCategory.name = category.name;
      existedCategory.query = category.query;
      existedCategory.type = category.type;
      existedCategory.from = 'config';
    } else {
      currentCustomCategories.set(key, {
        name: category.name,
        type: category.type,
        query: category.query,
        from: 'config',
        disabled: false,
      });
    }
  });

  const customCategoriesFromFileKeys = new Set(
    customCategoriesFromFile.map((c) => c.query + c.type),
  );
  currentCustomCategories.forEach((category) => {
    if (!customCategoriesFromFileKeys.has(category.query + category.type)) {
      category.from = 'custom';
    }
  });

  adminConfig.CustomCategories = Array.from(currentCustomCategories.values());

  const livesFromFile = Object.entries(fileConfig.lives || []);
  const currentLives = new Map(
    (adminConfig.LiveConfig || []).map((l) => [l.key, l]),
  );

  livesFromFile.forEach(([key, site]) => {
    const existingLive = currentLives.get(key);
    if (existingLive) {
      existingLive.name = site.name;
      existingLive.url = site.url;
      existingLive.ua = site.ua;
      existingLive.epg = site.epg;
      existingLive.from = 'config';
    } else {
      currentLives.set(key, {
        key,
        name: site.name,
        url: site.url,
        ua: site.ua,
        epg: site.epg,
        channelNumber: 0,
        from: 'config',
        disabled: false,
      });
    }
  });

  const livesFromFileKeys = new Set(livesFromFile.map(([key]) => key));
  currentLives.forEach((live) => {
    if (!livesFromFileKeys.has(live.key)) {
      live.from = 'custom';
    }
  });

  adminConfig.LiveConfig = Array.from(currentLives.values());

  return adminConfig;
}

export async function getInitConfig(
  configFile: string,
  subConfig: {
    URL: string;
    AutoUpdate: boolean;
    LastCheck: string;
  } = {
    URL: '',
    AutoUpdate: false,
    LastCheck: '',
  },
  prefetchedUsers?: string[],
): Promise<AdminConfig> {
  let cfgFile: ConfigFileStruct;
  try {
    cfgFile = JSON.parse(configFile) as ConfigFileStruct;
  } catch {
    cfgFile = {} as ConfigFileStruct;
  }
  const adminConfig: AdminConfig = {
    ConfigFile: configFile,
    ConfigSubscribtion: subConfig,
    SiteConfig: {
      SiteName: process.env.NEXT_PUBLIC_SITE_NAME || '卡拉米影视',
      Announcement:
        process.env.ANNOUNCEMENT ||
        '本网站仅提供影视信息搜索服务，所有内容均来自第三方网站。本站不存储任何视频资源，不对任何内容的准确性、合法性、完整性负责。',
      SearchDownstreamMaxPage:
        Number(process.env.NEXT_PUBLIC_SEARCH_MAX_PAGE) || 5,
      SiteInterfaceCacheTime: cfgFile.cache_time || 7200,
      DoubanProxyType: process.env.NEXT_PUBLIC_DOUBAN_PROXY_TYPE || 'direct',
      DoubanProxy: process.env.NEXT_PUBLIC_DOUBAN_PROXY || '',
      DoubanImageProxyType:
        process.env.NEXT_PUBLIC_DOUBAN_IMAGE_PROXY_TYPE || 'direct',
      DoubanImageProxy: process.env.NEXT_PUBLIC_DOUBAN_IMAGE_PROXY || '',
      DisableYellowFilter:
        process.env.NEXT_PUBLIC_DISABLE_YELLOW_FILTER === 'true',
      FluidSearch: process.env.NEXT_PUBLIC_FLUID_SEARCH !== 'false',
      CustomAdFilterCode: '',
      CustomAdFilterVersion: 0,
      // TMDB配置默认值
      TMDBApiKey: process.env.TMDB_API_KEY || '',
      TMDBLanguage: 'zh-CN',
      EnableTMDBActorSearch: false, // 默认关闭，需要配置API Key后手动开启
    },
    DanmuConfig: {
      apiBaseUrl: '',
    },
    GuestConfig: {
      enabled: true,
      sources: [],
    },
    HeroBannerConfig: [],
    UserConfig: {
      AllowRegister: true,
      Users: [],
    },
    SourceConfig: [],
    CustomCategories: [],
    LiveConfig: [],
  };

  // 补充用户信息
  let userNames: string[] = [];
  try {
    userNames = prefetchedUsers ?? (await db.getAllUsers());
  } catch (e) {
    console.error('获取用户列表失败:', e);
  }
  const ownerUser = process.env.USERNAME;
  const allUsers = userNames
    .filter((u) => u !== ownerUser)
    .map((u) => ({
      username: u,
      role: 'user',
      banned: false,
    }));
  if (ownerUser) {
    allUsers.unshift({
      username: ownerUser,
      role: 'owner',
      banned: false,
    });
  }
  adminConfig.UserConfig.Users = allUsers as any;

  // 从配置文件中补充源信息
  Object.entries(cfgFile.api_site || []).forEach(([key, site]) => {
    adminConfig.SourceConfig.push({
      key,
      name: site.name,
      api: site.api,
      detail: site.detail,
      from: 'config',
      disabled: false,
    });
  });

  // 从配置文件中补充自定义分类信息
  cfgFile.custom_category?.forEach((category) => {
    adminConfig.CustomCategories.push({
      name: category.name || category.query,
      type: category.type,
      query: category.query,
      from: 'config',
      disabled: false,
    });
  });

  // 从配置文件中补充直播源信息
  Object.entries(cfgFile.lives || []).forEach(([key, live]) => {
    if (!adminConfig.LiveConfig) {
      adminConfig.LiveConfig = [];
    }
    adminConfig.LiveConfig.push({
      key,
      name: live.name,
      url: live.url,
      ua: live.ua,
      epg: live.epg,
      channelNumber: 0,
      from: 'config',
      disabled: false,
    });
  });

  return adminConfig;
}

export async function configSelfCheck(
  adminConfig: AdminConfig,
  restoredUsers?: string[],
): Promise<AdminConfig> {
  if (!adminConfig.SiteConfig) {
    adminConfig.SiteConfig = {
      SiteName: process.env.NEXT_PUBLIC_SITE_NAME || '卡拉米影视',
      Announcement: '',
      SearchDownstreamMaxPage: 5,
      SiteInterfaceCacheTime: 7200,
      DoubanProxyType: 'direct',
      DoubanProxy: '',
      DoubanImageProxyType: 'direct',
      DoubanImageProxy: '',
      DisableYellowFilter: false,
      FluidSearch: true,
      CustomAdFilterCode: '',
      CustomAdFilterVersion: 0,
      TMDBApiKey: process.env.TMDB_API_KEY || '',
      TMDBLanguage: 'zh-CN',
      EnableTMDBActorSearch: false,
    };
  }
  if (!adminConfig.UserConfig) {
    adminConfig.UserConfig = { AllowRegister: true, Users: [] };
  }
  if (
    !adminConfig.UserConfig.Users ||
    !Array.isArray(adminConfig.UserConfig.Users)
  ) {
    adminConfig.UserConfig.Users = [];
  }

  // 每次自检同步数据库最新用户列表并保留现有顺序，避免 Redis SMEMBERS 无序触发无意义回写
  try {
    const dbUsers = restoredUsers ?? (await db.getAllUsers());
    const dbUserSet = new Set(dbUsers);
    const ownerUser = process.env.USERNAME;

    const existingUsers: AdminConfig['UserConfig']['Users'] = [];
    const seenExisting = new Set<string>();
    for (const user of adminConfig.UserConfig.Users) {
      if (dbUserSet.has(user.username) && !seenExisting.has(user.username)) {
        existingUsers.push(user);
        seenExisting.add(user.username);
      }
    }

    const newUsers = Array.from(dbUserSet)
      .filter((username) => !seenExisting.has(username))
      .sort()
      .map((username) => ({
        username,
        role: username === ownerUser ? ('owner' as const) : ('user' as const),
        banned: false,
      }));

    adminConfig.UserConfig.Users = [...existingUsers, ...newUsers];
  } catch (e) {
    console.error('获取最新用户列表失败:', e);
  }

  if (adminConfig.UserConfig.AllowRegister === undefined) {
    adminConfig.UserConfig.AllowRegister = true;
  }
  if (!adminConfig.SourceConfig || !Array.isArray(adminConfig.SourceConfig)) {
    adminConfig.SourceConfig = [];
  }
  if (
    !adminConfig.CustomCategories ||
    !Array.isArray(adminConfig.CustomCategories)
  ) {
    adminConfig.CustomCategories = [];
  }
  if (!adminConfig.LiveConfig || !Array.isArray(adminConfig.LiveConfig)) {
    adminConfig.LiveConfig = [];
  }
  if (typeof adminConfig.SiteConfig.CustomAdFilterCode !== 'string') {
    adminConfig.SiteConfig.CustomAdFilterCode = '';
  }
  if (typeof adminConfig.SiteConfig.CustomAdFilterVersion !== 'number') {
    adminConfig.SiteConfig.CustomAdFilterVersion = 0;
  }

  if (!adminConfig.NetDiskConfig) {
    adminConfig.NetDiskConfig = {
      enabled: true,
      pansouUrl: 'https://so.252035.xyz',
      timeout: 30,
      enabledCloudTypes: ['baidu', 'aliyun', 'quark'],
    };
  }

  if (!adminConfig.AIRecommendConfig) {
    adminConfig.AIRecommendConfig = {
      enabled: false,
      apiUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-3.5-turbo',
      temperature: 0.7,
      maxTokens: 3000,
    };
  }

  if (!adminConfig.YouTubeConfig) {
    adminConfig.YouTubeConfig = {
      enabled: false,
      apiKey: '',
      enableDemo: true,
      maxResults: 25,
      enabledRegions: ['US', 'CN', 'JP', 'KR', 'GB', 'DE', 'FR'],
      enabledCategories: [
        'Film & Animation',
        'Music',
        'Gaming',
        'News & Politics',
        'Entertainment',
      ],
    };
  }

  if (!adminConfig.DanmuConfig) {
    adminConfig.DanmuConfig = {
      apiBaseUrl: '',
    };
  }

  if (!adminConfig.GuestConfig) {
    adminConfig.GuestConfig = {
      enabled: true,
      sources: [],
    };
  }
  if (typeof adminConfig.GuestConfig.enabled !== 'boolean') {
    adminConfig.GuestConfig.enabled = true;
  }
  if (!Array.isArray(adminConfig.GuestConfig.sources)) {
    adminConfig.GuestConfig.sources = [];
  }

  // 仅当存在首页自定义 Banner 配置时做规范化与按 id 去重，避免对缺省旧配置触发无意义回写
  if (adminConfig.HeroBannerConfig !== undefined) {
    if (!Array.isArray(adminConfig.HeroBannerConfig)) {
      adminConfig.HeroBannerConfig = [];
    } else {
      const seenBannerIds = new Set<string>();
      adminConfig.HeroBannerConfig = adminConfig.HeroBannerConfig.filter(
        (banner) => {
          if (
            !banner ||
            typeof banner.id !== 'string' ||
            !banner.id.trim() ||
            typeof banner.title !== 'string' ||
            !banner.title.trim()
          ) {
            return false;
          }
          if (seenBannerIds.has(banner.id)) {
            return false;
          }
          seenBannerIds.add(banner.id);
          return true;
        },
      );
    }
  }

  // 站长变更自检与去重
  const ownerUser = process.env.USERNAME;
  const seenUsernames = new Set<string>();
  adminConfig.UserConfig.Users = adminConfig.UserConfig.Users.filter((user) => {
    if (seenUsernames.has(user.username)) {
      return false;
    }
    seenUsernames.add(user.username);
    return true;
  });

  if (ownerUser) {
    const originOwnerCfg = adminConfig.UserConfig.Users.find(
      (u) => u.username === ownerUser,
    );
    adminConfig.UserConfig.Users = adminConfig.UserConfig.Users.filter(
      (user) => user.username !== ownerUser,
    );
    adminConfig.UserConfig.Users.forEach((user) => {
      if (user.role === 'owner') {
        user.role = 'user';
      }
    });
    adminConfig.UserConfig.Users.unshift({
      username: ownerUser,
      role: 'owner',
      banned: false,
      enabledApis: originOwnerCfg?.enabledApis || undefined,
      tags: originOwnerCfg?.tags || undefined,
    });
  }

  // 采集源去重
  const seenSourceKeys = new Set<string>();
  adminConfig.SourceConfig = adminConfig.SourceConfig.filter((source) => {
    if (seenSourceKeys.has(source.key)) {
      return false;
    }
    seenSourceKeys.add(source.key);
    return true;
  });

  // 自定义分类去重
  const seenCustomCategoryKeys = new Set<string>();
  adminConfig.CustomCategories = adminConfig.CustomCategories.filter(
    (category) => {
      if (seenCustomCategoryKeys.has(category.query + category.type)) {
        return false;
      }
      seenCustomCategoryKeys.add(category.query + category.type);
      return true;
    },
  );

  // 直播源去重
  const seenLiveKeys = new Set<string>();
  adminConfig.LiveConfig =
    adminConfig.LiveConfig?.filter((live) => {
      if (seenLiveKeys.has(live.key)) {
        return false;
      }
      seenLiveKeys.add(live.key);
      return true;
    }) || [];

  return adminConfig;
}
