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
    jest.advanceTimersByTime(31000);
    mockGetAdminConfig.mockRejectedValueOnce(new Error('连接中断'));
    expect(await getConfig()).toEqual(config);
  } finally {
    jest.useRealTimers();
    clearConfigCache();
  }
});

it('超过 30s 软新鲜期后立即返回缓存并在后台单飞刷新（不阻塞当前请求）', async () => {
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
    jest.advanceTimersByTime(31000);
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
