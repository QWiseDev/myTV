/**
 * @jest-environment node
 */

const mockGetAdminConfig = jest.fn();
const mockGetAllUsers = jest.fn();

jest.mock('@/lib/db', () => ({
  db: {
    getAdminConfig: (...args: unknown[]) => mockGetAdminConfig(...args),
    getAllUsers: (...args: unknown[]) => mockGetAllUsers(...args),
    compareAndSetAdminConfig: jest.fn().mockResolvedValue(true),
    saveAdminConfig: jest.fn().mockResolvedValue(undefined),
  },
}));

import { AdminConfig } from './admin.types';
import {
  canAccessAdultModule,
  clearConfigCache,
  CONFIG_CACHE_TTL_MS,
  getAdultApiSites,
  getAvailableApiSites,
  getConfig,
  refineConfig,
  setCachedConfig,
} from './config';

const buildConfig = (overrides?: Partial<AdminConfig>): AdminConfig => ({
  ConfigFile: '',
  ConfigSubscribtion: { URL: '', AutoUpdate: false, LastCheck: '' },
  SiteConfig: {} as AdminConfig['SiteConfig'],
  UserConfig: { AllowRegister: true, Users: [] },
  SourceConfig: [
    {
      key: 'normal1',
      name: '常规源',
      api: 'https://n1.example.com/',
      from: 'custom',
      disabled: false,
    },
    {
      key: 'disabled1',
      name: '禁用源',
      api: 'https://n2.example.com/',
      from: 'custom',
      disabled: true,
    },
    {
      key: 'jp98.vip',
      name: '黄果',
      api: 'https://jp98.vip/api.php/provide/vod/',
      from: 'config',
      disabled: false,
      adult: true,
    },
  ],
  CustomCategories: [],
  ...overrides,
});

describe('adult source filtering (黄果模块)', () => {
  beforeEach(() => {
    mockGetAdminConfig.mockReset();
    mockGetAllUsers.mockReset();
    mockGetAdminConfig.mockResolvedValue(buildConfig());
    mockGetAllUsers.mockResolvedValue([]);
    clearConfigCache();
  });

  describe('getAvailableApiSites', () => {
    it('excludes adult and disabled sources', async () => {
      const sites = await getAvailableApiSites();
      expect(sites.map((s) => s.key)).toEqual(['normal1']);
    });

    it('still applies per-user enabledApis filtering', async () => {
      mockGetAdminConfig.mockResolvedValue(
        buildConfig({
          UserConfig: {
            AllowRegister: true,
            Users: [
              {
                username: 'alice',
                role: 'user',
                banned: false,
                enabledApis: ['normal1', 'jp98.vip'],
              },
            ],
          },
        }),
      );
      // configSelfCheck 会按 getAllUsers 重建用户列表，需包含 alice
      mockGetAllUsers.mockResolvedValue(['alice']);
      clearConfigCache();

      // enabledApis 含成人源 key 时，常规列表仍不含成人源
      const sites = await getAvailableApiSites('alice');
      expect(sites.map((s) => s.key)).toEqual(['normal1']);
    });
  });

  describe('getAdultApiSites', () => {
    it('returns only enabled adult sources', async () => {
      const sites = await getAdultApiSites();
      expect(sites.map((s) => s.key)).toEqual(['jp98.vip']);
    });

    it('按用户组 enabledApis 授权：未授权时返回空', async () => {
      mockGetAdminConfig.mockResolvedValue(
        buildConfig({
          UserConfig: {
            AllowRegister: true,
            Users: [
              {
                username: 'alice',
                role: 'user',
                banned: false,
                enabledApis: ['normal1'],
              },
            ],
          },
        }),
      );
      mockGetAllUsers.mockResolvedValue(['alice']);
      clearConfigCache();

      const sites = await getAdultApiSites('alice');
      expect(sites).toEqual([]);
      await expect(canAccessAdultModule('alice')).resolves.toBe(false);
    });

    it('按用户组 enabledApis 授权：授权后可访问', async () => {
      mockGetAdminConfig.mockResolvedValue(
        buildConfig({
          UserConfig: {
            AllowRegister: true,
            Users: [
              {
                username: 'alice',
                role: 'user',
                banned: false,
                enabledApis: ['normal1', 'jp98.vip'],
              },
            ],
          },
        }),
      );
      mockGetAllUsers.mockResolvedValue(['alice']);
      clearConfigCache();

      const sites = await getAdultApiSites('alice');
      expect(sites.map((s) => s.key)).toEqual(['jp98.vip']);
      await expect(canAccessAdultModule('alice')).resolves.toBe(true);
    });

    it('canAccessAdultModule：访客与不存在用户一律无权限', async () => {
      await expect(canAccessAdultModule(null)).resolves.toBe(false);
      await expect(canAccessAdultModule(undefined)).resolves.toBe(false);
      await expect(canAccessAdultModule('')).resolves.toBe(false);
    });
  });

  describe('refineConfig built-in adult source', () => {
    it('re-seeds the built-in adult source when missing', () => {
      const config = buildConfig({
        SourceConfig: [
          {
            key: 'normal1',
            name: '常规源',
            api: 'https://n1.example.com/',
            from: 'custom',
            disabled: false,
          },
        ],
      });

      const refined = refineConfig(config);
      const jp98 = refined.SourceConfig.find((s) => s.key === 'jp98.vip');
      expect(jp98).toBeDefined();
      expect(jp98?.adult).toBe(true);
      expect(jp98?.from).toBe('config');
    });

    it('forces adult flag on the built-in entry even when stored without it', () => {
      const config = buildConfig({
        SourceConfig: [
          {
            key: 'jp98.vip',
            name: '黄果',
            api: 'https://jp98.vip/api.php/provide/vod/',
            from: 'custom',
            disabled: false,
          },
        ],
      });

      const refined = refineConfig(config);
      const jp98 = refined.SourceConfig.find((s) => s.key === 'jp98.vip');
      expect(jp98?.adult).toBe(true);
      expect(jp98?.from).toBe('config');
    });
  });
});

export {};

it('冷启动配置读失败时向上抛错，不写默认配置', async () => {
  clearConfigCache();
  const { db } = await import('./db');
  jest.mocked(db.saveAdminConfig).mockClear();
  mockGetAdminConfig.mockRejectedValueOnce(new Error('连接中断'));
  await expect(getConfig()).rejects.toThrow('连接中断');
  expect(db.saveAdminConfig).not.toHaveBeenCalled();
});

it('配置刷新失败时沿用最后一次成功结果', async () => {
  const config = buildConfig();
  jest.useFakeTimers();
  try {
    await setCachedConfig(config);
    jest.advanceTimersByTime(CONFIG_CACHE_TTL_MS + 1000);
    mockGetAdminConfig.mockRejectedValueOnce(new Error('连接中断'));
    expect(await getConfig()).toEqual(config);
  } finally {
    jest.useRealTimers();
    clearConfigCache();
  }
});

it('超过缓存新鲜期后立即返回缓存并在后台单飞刷新（不阻塞当前请求）', async () => {
  const initialConfig = buildConfig();
  const refreshedConfig = buildConfig();
  refreshedConfig.SiteConfig.SiteName = 'RefreshedSite';
  let resolveRefresh!: (value: AdminConfig) => void;
  const pendingRefresh = new Promise<AdminConfig>((resolve) => {
    resolveRefresh = resolve;
  });

  jest.useFakeTimers();
  try {
    await setCachedConfig(initialConfig);
    mockGetAdminConfig.mockClear();
    jest.advanceTimersByTime(CONFIG_CACHE_TTL_MS - 1000);
    expect(await getConfig()).toEqual(initialConfig);
    expect(mockGetAdminConfig).not.toHaveBeenCalled();

    jest.advanceTimersByTime(2000);
    mockGetAdminConfig.mockReturnValueOnce(pendingRefresh);

    // 即使后台刷新尚未返回，getConfig 也会在 SWR 窗口内立即返回旧缓存（深拷贝防调用方污染）
    expect(await getConfig()).toEqual(initialConfig);
    expect(mockGetAdminConfig).toHaveBeenCalledTimes(1);

    resolveRefresh(refreshedConfig);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(await getConfig()).toEqual(refreshedConfig);
  } finally {
    jest.useRealTimers();
    clearConfigCache();
  }
});

it('SMEMBERS 返回用户顺序变化时不触发无意义的 admin:config 回写', async () => {
  const { db } = await import('./db');
  const prevOwner = process.env.USERNAME;
  process.env.USERNAME = 'owner1';
  try {
    const storedConfig = buildConfig({
      SiteConfig: {
        CustomAdFilterCode: '',
        CustomAdFilterVersion: 0,
      } as AdminConfig['SiteConfig'],
      UserConfig: {
        AllowRegister: true,
        Users: [
          { username: 'owner1', role: 'owner', banned: false },
          { username: 'bob', role: 'user', banned: false },
          { username: 'alice', role: 'user', banned: false },
        ],
      },
      LiveConfig: [],
      NetDiskConfig: {
        enabled: true,
        pansouUrl: 'https://so.252035.xyz',
        timeout: 30,
        enabledCloudTypes: ['baidu', 'aliyun', 'quark'],
      },
      AIRecommendConfig: {
        enabled: false,
        apiUrl: 'https://api.openai.com/v1',
        apiKey: '',
        model: 'gpt-3.5-turbo',
        temperature: 0.7,
        maxTokens: 3000,
      },
      YouTubeConfig: {
        enabled: false,
        apiKey: '',
        enableDemo: true,
        maxResults: 25,
        enabledRegions: ['US'],
        enabledCategories: ['Music'],
      },
      DanmuConfig: { apiBaseUrl: '' },
      GuestConfig: { enabled: true, sources: [] },
    });

    clearConfigCache();
    jest.mocked(db.compareAndSetAdminConfig).mockClear();
    mockGetAdminConfig.mockResolvedValueOnce(structuredClone(storedConfig));
    // 模拟 Redis SMEMBERS 返回顺序与现有配置不同
    mockGetAllUsers.mockResolvedValueOnce(['alice', 'owner1', 'bob']);

    const loaded = await getConfig();
    expect(loaded.UserConfig.Users.map((u) => u.username)).toEqual([
      'owner1',
      'bob',
      'alice',
    ]);
    expect(db.compareAndSetAdminConfig).not.toHaveBeenCalled();
  } finally {
    if (prevOwner === undefined) delete process.env.USERNAME;
    else process.env.USERNAME = prevOwner;
    clearConfigCache();
  }
});

it('getConfig({ fresh: true }) 绕过内存缓存直读最新配置并刷新缓存', async () => {
  const staleConfig = buildConfig();
  staleConfig.SiteConfig.SiteName = 'StaleSite';
  const latestConfig = buildConfig();
  latestConfig.SiteConfig.SiteName = 'LatestSite';

  try {
    await setCachedConfig(staleConfig);
    mockGetAdminConfig.mockClear();
    mockGetAdminConfig.mockResolvedValueOnce(structuredClone(latestConfig));
    mockGetAllUsers.mockResolvedValueOnce([]);

    // 普通读取命中缓存
    expect((await getConfig()).SiteConfig.SiteName).toBe('StaleSite');
    expect(mockGetAdminConfig).not.toHaveBeenCalled();

    // fresh 读取强制直连 DB 并更新缓存
    const fresh = await getConfig({ fresh: true });
    expect(fresh.SiteConfig.SiteName).toBe('LatestSite');
    expect(mockGetAdminConfig).toHaveBeenCalledTimes(1);
    expect((await getConfig()).SiteConfig.SiteName).toBe('LatestSite');
  } finally {
    clearConfigCache();
  }
});
