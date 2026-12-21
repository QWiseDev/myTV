/* eslint-disable @typescript-eslint/no-explicit-any */

import fs from 'fs';
import path from 'path';

import { db } from '@/lib/db';
import { retainBackgroundTask } from '@/lib/request-scope';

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

export const API_CONFIG = {
  search: {
    path: '?ac=videolist&wd=',
    pagePath: '?ac=videolist&wd={query}&pg={page}',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Accept: 'application/json',
    },
  },
  detail: {
    path: '?ac=videolist&ids=',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Accept: 'application/json',
    },
  },
};

// 在模块加载时根据环境决定配置来源（SWR + 单飞合并 + 代际防覆写，避免缓存过期阻塞 RSC/API）
export const CONFIG_CACHE_TTL_MS = 30 * 60 * 1000;
export const CONFIG_STALE_MAX_AGE_MS = 60 * 60 * 1000;
let cachedConfig: AdminConfig | null = null;
let cachedConfigLoadedAt = 0;
let configLoadPromise: Promise<AdminConfig> | null = null;
let configCacheGeneration = 0;

// 从配置文件补充管理员配置
export function refineConfig(adminConfig: AdminConfig): AdminConfig {
  let fileConfig: ConfigFileStruct;
  try {
    fileConfig = JSON.parse(adminConfig.ConfigFile) as ConfigFileStruct;
  } catch (e) {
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

  // 将 Map 转换回数组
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

  // 检查现有 CustomCategories 是否在 fileConfig.custom_category 中，如果不在则标记为 custom
  const customCategoriesFromFileKeys = new Set(
    customCategoriesFromFile.map((c) => c.query + c.type),
  );
  currentCustomCategories.forEach((category) => {
    if (!customCategoriesFromFileKeys.has(category.query + category.type)) {
      category.from = 'custom';
    }
  });

  // 将 Map 转换回数组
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
    } else {
      // 如果不存在，创建新条目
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

  // 检查现有 LiveConfig 是否在 fileConfig.lives 中，如果不在则标记为 custom
  const livesFromFileKeys = new Set(livesFromFile.map(([key]) => key));
  currentLives.forEach((live) => {
    if (!livesFromFileKeys.has(live.key)) {
      live.from = 'custom';
    }
  });

  // 将 Map 转换回数组
  adminConfig.LiveConfig = Array.from(currentLives.values());

  return adminConfig;
}

async function getInitConfig(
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
  } catch (e) {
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
      AllowRegister: true, // 默认允许注册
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
  const allUsers = userNames
    .filter((u) => u !== process.env.USERNAME)
    .map((u) => ({
      username: u,
      role: 'user',
      banned: false,
    }));
  allUsers.unshift({
    username: process.env.USERNAME!,
    role: 'owner',
    banned: false,
  });
  adminConfig.UserConfig.Users = allUsers as any;

  // 从配置文件中补充源信息
  Object.entries(cfgFile.api_site || []).forEach(([key, site]) => {
    adminConfig.SourceConfig.push({
      key: key,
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

function startConfigRefresh(forceNew = false): Promise<AdminConfig> {
  if (!forceNew && configLoadPromise) {
    return configLoadPromise;
  }

  const generation = configCacheGeneration;
  const loadPromise = (async (): Promise<AdminConfig> => {
    let adminConfig: AdminConfig | null;
    let prefetchedUsers: string[] | undefined;
    let isNewConfig = false;

    try {
      // 并行读取管理员配置与用户列表，避免冷启动或后台刷新时串行两次 DB 往返
      const [loadedConfig, loadedUsers] = await Promise.all([
        db.getAdminConfig(),
        db.getAllUsers().catch((e) => {
          console.error('获取最新用户列表失败:', e);
          return undefined;
        }),
      ]);
      adminConfig = loadedConfig;
      prefetchedUsers = loadedUsers;
    } catch (e) {
      console.error('[CONFIG] 获取管理员配置失败:', e);
      if (!forceNew && cachedConfig && generation === configCacheGeneration) {
        return cachedConfig;
      }
      throw e;
    }

    // 保存原始配置快照，用于后续比较
    const originalConfigSnapshot = adminConfig
      ? JSON.stringify(adminConfig)
      : null;

    // db 中无配置，执行一次初始化
    if (!adminConfig) {
      adminConfig = await getInitConfig('', undefined, prefetchedUsers);
      isNewConfig = true;
    }

    adminConfig = refineConfig(adminConfig);
    adminConfig = await configSelfCheck(adminConfig, prefetchedUsers);

    // 规范化回写也要校验原始版本，防止冷启动读覆盖另一实例的管理员操作。
    if (
      generation === configCacheGeneration &&
      (isNewConfig || JSON.stringify(adminConfig) !== originalConfigSnapshot)
    ) {
      const save = db.compareAndSetAdminConfig(
        originalConfigSnapshot,
        adminConfig,
      );
      if (isNewConfig) {
        if (!(await save)) {
          // 另一实例抢先完成初始化，使用已落库的版本。
          const winner = await db.getAdminConfig();
          if (!winner) throw new Error('初始化管理员配置失败');
          adminConfig = await configSelfCheck(
            refineConfig(winner),
            prefetchedUsers,
          );
        }
      } else {
        retainBackgroundTask(
          save.then((saved) => {
            if (!saved && generation === configCacheGeneration)
              clearConfigCache();
          }),
        );
      }
    }
    if (generation === configCacheGeneration) {
      cachedConfig = adminConfig;
      cachedConfigLoadedAt = Date.now();
    }

    return structuredClone(adminConfig);
  })();

  configLoadPromise = loadPromise;
  void loadPromise
    .catch(() => undefined)
    .finally(() => {
      if (configLoadPromise === loadPromise) {
        configLoadPromise = null;
      }
    });

  return loadPromise;
}

// 耗时任务完成后重新读取并合并，冲突时只重做纯内存修改。
export async function mergeLatestConfig(
  apply: (config: AdminConfig) => void | Promise<void>,
) {
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const current = await db.getAdminConfig();
    if (!current) {
      clearConfigCache();
      await getConfig();
      continue;
    }
    const expected = JSON.stringify(current);
    // 兼容旧配置缺失字段，避免直接将未规范化的内容发布到内存缓存。
    if (
      !current.UserConfig?.Users ||
      !Array.isArray(current.SourceConfig) ||
      !Array.isArray(current.LiveConfig)
    ) {
      await configSelfCheck(refineConfig(current));
    }
    await apply(current);
    if (
      expected === JSON.stringify(current) ||
      (await db.compareAndSetAdminConfig(expected, current))
    ) {
      await setCachedConfig(current);
      return structuredClone(current);
    }
  }
  throw new Error('管理员配置已被并发修改，请重试');
}

let configMutationQueue: Promise<unknown> = Promise.resolve();

/**
 * 同实例串行执行，跨实例发生冲突时重试。回调只修改传入的配置。
 */
export async function mutateAdminConfig(
  mutator: (config: AdminConfig) => void | Promise<void>,
): Promise<AdminConfig> {
  const run = () => mergeLatestConfig(mutator);

  const resultPromise = configMutationQueue.then(run, run);
  configMutationQueue = resultPromise.then(
    () => undefined,
    () => undefined,
  );
  return resultPromise;
}

export async function getConfig(options?: {
  fresh?: boolean;
}): Promise<AdminConfig> {
  if (options?.fresh) {
    return startConfigRefresh(true);
  }
  if (cachedConfig) {
    const age = Date.now() - cachedConfigLoadedAt;
    // 返回深拷贝，防止调用方原地修改污染进程内共享缓存
    if (age < CONFIG_CACHE_TTL_MS) {
      return structuredClone(cachedConfig);
    }
    // SWR 窗口内立即返回上次成功配置并在后台单飞刷新，避免缓存过期阻塞 RSC/API
    if (age < CONFIG_STALE_MAX_AGE_MS) {
      retainBackgroundTask(startConfigRefresh());
      return structuredClone(cachedConfig);
    }
  }

  return startConfigRefresh();
}

// 清除配置缓存，强制重新从数据库读取
export function clearConfigCache(): void {
  configCacheGeneration += 1;
  cachedConfig = null;
  cachedConfigLoadedAt = 0;
  configLoadPromise = null;
}

export async function configSelfCheck(
  adminConfig: AdminConfig,
  restoredUsers?: string[],
): Promise<AdminConfig> {
  // 确保必要的属性存在和初始化
  if (!adminConfig.UserConfig) {
    adminConfig.UserConfig = { AllowRegister: true, Users: [] };
  }
  if (
    !adminConfig.UserConfig.Users ||
    !Array.isArray(adminConfig.UserConfig.Users)
  ) {
    adminConfig.UserConfig.Users = [];
  }

  // 🔥 关键修复：每次都从数据库获取最新的用户列表
  try {
    const dbUsers = restoredUsers ?? (await db.getAllUsers());
    const dbUserSet = new Set(dbUsers);
    const ownerUser = process.env.USERNAME;

    // 保留现有配置中的用户顺序，避免 Redis SMEMBERS 无序返回触发无意义的 admin:config 回写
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

    // 更新用户列表
    adminConfig.UserConfig.Users = [...existingUsers, ...newUsers];
  } catch (e) {
    console.error('获取最新用户列表失败:', e);
    // 失败时继续使用现有配置
  }
  // 确保 AllowRegister 有默认值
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

  // 确保网盘搜索配置有默认值
  if (!adminConfig.NetDiskConfig) {
    adminConfig.NetDiskConfig = {
      enabled: true, // 默认启用
      pansouUrl: 'https://so.252035.xyz', // 默认公益服务
      timeout: 30, // 默认30秒超时
      enabledCloudTypes: ['baidu', 'aliyun', 'quark'], // 默认只启用百度、阿里、夸克三大主流网盘
    };
  }

  // 确保AI推荐配置有默认值
  if (!adminConfig.AIRecommendConfig) {
    adminConfig.AIRecommendConfig = {
      enabled: false, // 默认关闭
      apiUrl: 'https://api.openai.com/v1', // 默认OpenAI API
      apiKey: '', // 默认为空，需要管理员配置
      model: 'gpt-3.5-turbo', // 默认模型
      temperature: 0.7, // 默认温度
      maxTokens: 3000, // 默认最大token数
    };
  }

  // 确保YouTube配置有默认值
  if (!adminConfig.YouTubeConfig) {
    adminConfig.YouTubeConfig = {
      enabled: false, // 默认关闭
      apiKey: '', // 默认为空，需要管理员配置
      enableDemo: true, // 默认启用演示模式
      maxResults: 25, // 默认每页25个结果
      enabledRegions: ['US', 'CN', 'JP', 'KR', 'GB', 'DE', 'FR'], // 默认启用的地区
      enabledCategories: [
        'Film & Animation',
        'Music',
        'Gaming',
        'News & Politics',
        'Entertainment',
      ], // 默认启用的分类
    };
  }

  if (!adminConfig.DanmuConfig) {
    adminConfig.DanmuConfig = {
      apiBaseUrl: '',
    };
  }

  // 确保访客模式配置有默认值（缺省 = 开启访客访问 + 使用默认访客源集合，与历史行为一致）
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

  // 站长变更自检
  const ownerUser = process.env.USERNAME;

  // 去重
  const seenUsernames = new Set<string>();
  adminConfig.UserConfig.Users = adminConfig.UserConfig.Users.filter((user) => {
    if (seenUsernames.has(user.username)) {
      return false;
    }
    seenUsernames.add(user.username);
    return true;
  });
  // 过滤站长
  const originOwnerCfg = adminConfig.UserConfig.Users.find(
    (u) => u.username === ownerUser,
  );
  adminConfig.UserConfig.Users = adminConfig.UserConfig.Users.filter(
    (user) => user.username !== ownerUser,
  );
  // 其他用户不得拥有 owner 权限
  adminConfig.UserConfig.Users.forEach((user) => {
    if (user.role === 'owner') {
      user.role = 'user';
    }
  });
  // 重新添加回站长
  adminConfig.UserConfig.Users.unshift({
    username: ownerUser!,
    role: 'owner',
    banned: false,
    enabledApis: originOwnerCfg?.enabledApis || undefined,
    tags: originOwnerCfg?.tags || undefined,
  });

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

export async function resetConfig() {
  let originConfig: AdminConfig | null = null;
  try {
    originConfig = await db.getAdminConfig();
  } catch (e) {
    console.error('获取管理员配置失败:', e);
  }
  if (!originConfig) {
    originConfig = {} as AdminConfig;
  }
  const adminConfig = await getInitConfig(
    originConfig.ConfigFile,
    originConfig.ConfigSubscribtion,
  );
  configCacheGeneration += 1;
  cachedConfig = adminConfig;
  cachedConfigLoadedAt = Date.now();
  configLoadPromise = null;
  await db.saveAdminConfig(adminConfig);
  await db.deleteCache?.('guest-home-rows').catch(() => undefined);

  return;
}

export async function getCacheTime(): Promise<number> {
  const config = await getConfig();
  return config.SiteConfig.SiteInterfaceCacheTime || 7200;
}

/** SourceConfig 条目按用户 enabledApis/tags 过滤后映射为 ApiSite */
function filterSitesForUser(
  sites: AdminConfig['SourceConfig'],
  config: AdminConfig,
  user?: string,
): ApiSite[] {
  const toApiSite = (s: AdminConfig['SourceConfig'][number]): ApiSite => ({
    key: s.key,
    name: s.name,
    api: s.api,
    detail: s.detail,
  });

  if (!user) {
    return sites.map(toApiSite);
  }

  const userConfig = config.UserConfig.Users.find((u) => u.username === user);
  if (!userConfig) {
    return sites.map(toApiSite);
  }

  // 优先根据用户自己的 enabledApis 配置查找
  if (userConfig.enabledApis && userConfig.enabledApis.length > 0) {
    const userApiSitesSet = new Set(userConfig.enabledApis);
    return sites.filter((s) => userApiSitesSet.has(s.key)).map(toApiSite);
  }

  // 如果没有 enabledApis 配置，则根据 tags 查找
  if (userConfig.tags && userConfig.tags.length > 0 && config.UserConfig.Tags) {
    const enabledApisFromTags = new Set<string>();

    // 遍历用户的所有 tags，收集对应的 enabledApis
    userConfig.tags.forEach((tagName) => {
      const tagConfig = config.UserConfig.Tags?.find((t) => t.name === tagName);
      if (tagConfig && tagConfig.enabledApis) {
        tagConfig.enabledApis.forEach((apiKey) =>
          enabledApisFromTags.add(apiKey),
        );
      }
    });

    if (enabledApisFromTags.size > 0) {
      return sites.filter((s) => enabledApisFromTags.has(s.key)).map(toApiSite);
    }
  }

  // 如果都没有配置，返回所有可用的 API 站点
  return sites.map(toApiSite);
}

/** 常规源：排除成人源（黄果模块专用源不参与全局搜索/换源/默认片源库） */
export async function getAvailableApiSites(user?: string): Promise<ApiSite[]> {
  const config = await getConfig();
  const sites = config.SourceConfig.filter((s) => !s.disabled && !s.adult);
  return filterSitesForUser(sites, config, user);
}

/** 成人源：仅黄果模块使用，按用户组 enabledApis 授权（访客不可见） */
export async function getAdultApiSites(user?: string): Promise<ApiSite[]> {
  const config = await getConfig();
  const sites = config.SourceConfig.filter((s) => !s.disabled && s.adult);
  return filterSitesForUser(sites, config, user);
}

/**
 * 用户是否有权访问黄果模块（成人源）：
 * 依据用户组/用户自身 enabledApis 是否包含至少一个启用的成人源，
 * 与 getAdultApiSites 的过滤口径一致，供导航菜单与页面守卫使用。
 * 无任何可用成人源（全部禁用）时一律视为无权限。
 */
export async function canAccessAdultModule(
  username?: string | null,
): Promise<boolean> {
  if (!username) return false;
  const adultSites = await getAdultApiSites(username);
  return adultSites.length > 0;
}

export async function setCachedConfig(config: AdminConfig) {
  configCacheGeneration += 1;
  configLoadPromise = null;
  cachedConfig = structuredClone(config);
  cachedConfigLoadedAt = Date.now();
}

// 特殊功能权限检查
export async function hasSpecialFeaturePermission(
  username: string,
  feature: 'ai-recommend' | 'youtube-search',
  providedConfig?: AdminConfig,
): Promise<boolean> {
  try {
    // 站长默认拥有所有权限
    if (username === process.env.USERNAME) {
      return true;
    }

    // 使用提供的配置或获取新配置
    const config = providedConfig || (await getConfig());
    const userConfig = config.UserConfig.Users.find(
      (u) => u.username === username,
    );

    // 如果用户不在配置中，检查是否是新注册用户
    if (!userConfig) {
      // 新注册用户默认无特殊功能权限，但不阻止基本访问
      // 这里返回false是正确的，因为新用户默认不应该有AI/YouTube权限
      return false;
    }

    // 管理员默认拥有所有权限
    if (userConfig.role === 'admin') {
      return true;
    }

    // 普通用户需要检查特殊功能权限
    // 优先检查用户直接配置的 enabledApis
    if (userConfig.enabledApis && userConfig.enabledApis.length > 0) {
      return userConfig.enabledApis.includes(feature);
    }

    // 如果没有直接配置，检查用户组 tags 的权限
    if (
      userConfig.tags &&
      userConfig.tags.length > 0 &&
      config.UserConfig.Tags
    ) {
      for (const tagName of userConfig.tags) {
        const tagConfig = config.UserConfig.Tags.find(
          (t) => t.name === tagName,
        );
        if (
          tagConfig &&
          tagConfig.enabledApis &&
          tagConfig.enabledApis.includes(feature)
        ) {
          return true;
        }
      }
    }

    // 默认情况下，普通用户无权使用特殊功能
    return false;
  } catch (error) {
    console.error('权限检查失败:', error);
    // 出错时，如果是站长则返回true，否则返回false
    return username === process.env.USERNAME;
  }
}

const SOURCE_BACKUP_DIR = path.resolve(
  process.cwd(),
  '.data',
  'source-backups',
);

function resolveSafeBackupPath(backupFile: string): string {
  const safeName = path.basename(backupFile.trim());
  if (!safeName || !/^[a-zA-Z0-9._-]+\.json$/.test(safeName)) {
    throw new Error('非法的备份文件名');
  }

  const candidateInDir = path.resolve(SOURCE_BACKUP_DIR, safeName);
  if (
    candidateInDir.startsWith(`${SOURCE_BACKUP_DIR}${path.sep}`) &&
    fs.existsSync(candidateInDir)
  ) {
    return candidateInDir;
  }

  const cwdRoot = path.resolve(/*turbopackIgnore: true*/ process.cwd());
  const legacyInCwd = path.resolve(/*turbopackIgnore: true*/ cwdRoot, safeName);
  if (
    legacyInCwd.startsWith(`${cwdRoot}${path.sep}`) &&
    fs.existsSync(legacyInCwd)
  ) {
    return legacyInCwd;
  }

  throw new Error(`备份文件不存在: ${safeName}`);
}

/**
 * 🚀 删除所有视频源（仅管理员操作）
 * @returns 返回被删除的视频源数量
 */
export async function deleteAllVideoSources(): Promise<{
  deletedCount: number;
  backupFile: string;
}> {
  const config = await getConfig();
  const sourcesToDelete = [...(config.SourceConfig || [])];

  if (sourcesToDelete.length === 0) {
    return { deletedCount: 0, backupFile: '' };
  }

  // 创建备份在受控目录，并返回纯文件名避免路径泄露/拼接
  fs.mkdirSync(SOURCE_BACKUP_DIR, { recursive: true });
  const backupFile = `sources-backup-${Date.now()}.json`;
  const backupPath = path.join(SOURCE_BACKUP_DIR, backupFile);

  fs.writeFileSync(
    backupPath,
    JSON.stringify(sourcesToDelete, null, 2),
    'utf-8',
  );

  // 清空视频源
  config.SourceConfig = [];

  // 清除缓存并保存
  await setCachedConfig(config);
  await db.saveAdminConfig(config);
  await db.deleteCache?.('guest-home-rows').catch(() => undefined);

  return {
    deletedCount: sourcesToDelete.length,
    backupFile,
  };
}

/**
 * 🚀 恢复视频源（仅管理员操作）
 * @param backupFile 备份文件名
 * @returns 返回恢复的视频源数量
 */
export async function restoreVideoSources(
  backupFile: string,
): Promise<{ restoredCount: number }> {
  const safePath = resolveSafeBackupPath(backupFile);
  const backupData = JSON.parse(
    fs.readFileSync(/*turbopackIgnore: true*/ safePath, 'utf-8'),
  );

  if (!Array.isArray(backupData)) {
    throw new Error('备份文件格式错误: 不是一个有效的数组');
  }

  const validSources = backupData.filter(
    (item) =>
      item &&
      typeof item === 'object' &&
      typeof item.key === 'string' &&
      typeof item.name === 'string' &&
      typeof item.api === 'string',
  );

  const config = await getConfig();

  // 添加到当前配置中（按 key 去重）
  const existingKeys = new Set((config.SourceConfig || []).map((s) => s.key));
  const merged = [...(config.SourceConfig || [])];
  let restoredCount = 0;
  for (const item of validSources) {
    if (!existingKeys.has(item.key)) {
      merged.push(item);
      existingKeys.add(item.key);
      restoredCount++;
    }
  }
  config.SourceConfig = merged;

  const checkedConfig = await configSelfCheck(config);
  await setCachedConfig(checkedConfig);
  await db.saveAdminConfig(checkedConfig);

  return { restoredCount };
}
