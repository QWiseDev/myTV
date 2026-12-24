import { db } from '@/lib/db';
import { retainBackgroundTask } from '@/lib/request-scope';

import { AdminConfig } from './admin.types';
import {
  runDeleteAllVideoSources,
  runRestoreVideoSources,
} from './config-backup';
import {
  type ApiSite,
  configSelfCheck,
  getInitConfig,
  refineConfig,
} from './config-defaults';
import {
  checkSpecialFeaturePermission,
  filterSitesForUser,
} from './config-permissions';

export {
  type ApiSite,
  BUILT_IN_ADULT_SOURCES,
  configSelfCheck,
  type LiveCfg,
  refineConfig,
} from './config-defaults';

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

    return adminConfig;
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
    return structuredClone(await startConfigRefresh(true));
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

  // 并发冷启动共享同一 loadPromise 时，每个调用方各自获取独立副本
  return structuredClone(await startConfigRefresh());
}

// 清除配置缓存，强制重新从数据库读取
export function clearConfigCache(): void {
  configCacheGeneration += 1;
  cachedConfig = null;
  cachedConfigLoadedAt = 0;
  configLoadPromise = null;
}

export async function resetConfig() {
  const run = async () => {
    let originConfig: AdminConfig | null = null;
    try {
      originConfig = await db.getAdminConfig();
    } catch (e) {
      console.error('获取管理员配置失败:', e);
    }
    if (!originConfig) {
      originConfig = {} as AdminConfig;
    }
    let adminConfig = await getInitConfig(
      originConfig.ConfigFile,
      originConfig.ConfigSubscribtion,
    );
    adminConfig = await configSelfCheck(refineConfig(adminConfig));
    configCacheGeneration += 1;
    cachedConfig = adminConfig;
    cachedConfigLoadedAt = Date.now();
    configLoadPromise = null;
    await db.saveAdminConfig(adminConfig);
    await db.deleteCache?.('guest-home-rows').catch(() => undefined);
  };

  const resultPromise = configMutationQueue.then(run, run);
  configMutationQueue = resultPromise.then(
    () => undefined,
    () => undefined,
  );
  await resultPromise;
}

export async function getCacheTime(): Promise<number> {
  const config = await getConfig();
  return config.SiteConfig.SiteInterfaceCacheTime || 7200;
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
  return checkSpecialFeaturePermission(
    username,
    feature,
    () => getConfig(),
    providedConfig,
  );
}

/**
 * 删除所有视频源并创建备份文件（仅管理员操作）
 */
export async function deleteAllVideoSources(): Promise<{
  deletedCount: number;
  backupFile: string;
}> {
  return runDeleteAllVideoSources({
    getFreshConfig: () => getConfig({ fresh: true }),
    mutateConfig: mutateAdminConfig,
  });
}

/**
 * 从备份文件恢复视频源（仅管理员操作）
 */
export async function restoreVideoSources(
  backupFile: string,
): Promise<{ restoredCount: number }> {
  return runRestoreVideoSources(backupFile, {
    mutateConfig: mutateAdminConfig,
    selfCheck: configSelfCheck,
  });
}
