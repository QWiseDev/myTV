import type { AdminConfig } from './admin.types';
import type { ApiSite } from './config';

/** SourceConfig 条目按用户 enabledApis/tags 过滤后映射为 ApiSite */
export function filterSitesForUser(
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

  return sites.map(toApiSite);
}

/**
 * 检查用户是否拥有指定特殊功能权限（ai-recommend / youtube-search）。
 */
export async function checkSpecialFeaturePermission(
  username: string,
  feature: 'ai-recommend' | 'youtube-search',
  getLatestConfig: () => Promise<AdminConfig>,
  providedConfig?: AdminConfig,
): Promise<boolean> {
  try {
    if (username === process.env.USERNAME) {
      return true;
    }

    const config = providedConfig || (await getLatestConfig());
    const userConfig = config.UserConfig.Users.find(
      (u) => u.username === username,
    );

    if (!userConfig) {
      return false;
    }

    if (userConfig.role === 'admin') {
      return true;
    }

    if (userConfig.enabledApis && userConfig.enabledApis.length > 0) {
      return userConfig.enabledApis.includes(feature);
    }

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

    return false;
  } catch (error) {
    console.error('权限检查失败:', error);
    return username === process.env.USERNAME;
  }
}
