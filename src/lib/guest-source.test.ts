/**
 * @jest-environment node
 */

const mockGetConfig = jest.fn();
const mockGetAvailableApiSites = jest.fn();
const mockGetAdultApiSites = jest.fn();

jest.mock('@/lib/db', () => ({
  db: { rateWindow: jest.fn().mockRejectedValue(new Error('offline')) },
}));

jest.mock('@/lib/config', () => ({
  // 惰性引用：jest.mock 工厂在模块初始化阶段执行，须等测试体运行时才能拿到 mock 实例
  getConfig: (...args: unknown[]) => mockGetConfig(...args),
  getAvailableApiSites: (...args: unknown[]) =>
    mockGetAvailableApiSites(...args),
  getAdultApiSites: (...args: unknown[]) => mockGetAdultApiSites(...args),
}));

import {
  checkGuestRateLimit,
  getGuestConfig,
  getGuestSources,
  getPrimaryGuestSource,
  isSourceAllowedForRequest,
  requireGuestAccessOrResponse,
  resolveAllowedSourceForRequest,
} from './guest-source';

const MTZY_SITE = {
  key: 'mtzy.me',
  name: '奶茶',
  api: 'https://mtzy.me/api.php/provide/vod/',
};
const IQIYI_SITE = {
  key: 'iqiyizyapi.com',
  name: '爱奇艺',
  api: 'https://iqiyizyapi.com/api.php/provide/vod/',
};
const BFZY_SITE = {
  key: 'bfzy.tv',
  name: '暴风',
  api: 'https://bfzy.tv/api.php/provide/vod/',
};
const XINLANG_SITE = {
  key: 'xinlangapi.com',
  name: '新浪',
  api: 'https://xinlangapi.com/api.php/provide/vod/',
};
const OTHER_SITE = {
  key: 'other',
  name: '其他源',
  api: 'https://other.example.com',
};
const ADULT_SITE = {
  key: 'jp98.vip',
  name: '黄果',
  api: 'https://jp98.vip/api.php/provide/vod/',
};

const makeRequest = (ip = '1.2.3.4') =>
  ({
    headers: new Headers({ 'x-forwarded-for': ip }),
  }) as unknown as Parameters<typeof checkGuestRateLimit>[0];

describe('guest-source（多访客源）', () => {
  beforeEach(() => {
    mockGetConfig.mockReset();
    // 默认无 GuestConfig（旧配置）：enabled 缺省视为 true，sources 缺省回退默认集合
    mockGetConfig.mockResolvedValue({});
    mockGetAvailableApiSites.mockReset();
    mockGetAdultApiSites.mockReset();
    mockGetAdultApiSites.mockResolvedValue([]);
  });

  describe('getGuestConfig', () => {
    it('配置缺省时回退默认值（开启 + 空源集合）', async () => {
      await expect(getGuestConfig()).resolves.toEqual({
        enabled: true,
        sources: [],
      });
    });

    it('读取管理页配置并过滤非法 key', async () => {
      mockGetConfig.mockResolvedValue({
        GuestConfig: {
          enabled: true,
          sources: ['mtzy.me', '', '  ', 'bfzy.tv', 123 as unknown as string],
        },
      });

      await expect(getGuestConfig()).resolves.toEqual({
        enabled: true,
        sources: ['mtzy.me', 'bfzy.tv'],
      });
    });

    it('getConfig 抛错时按默认开启处理，避免整站访客被锁死', async () => {
      mockGetConfig.mockRejectedValue(new Error('redis down'));

      await expect(getGuestConfig()).resolves.toEqual({
        enabled: true,
        sources: [],
      });
    });
  });

  describe('getGuestSources', () => {
    it('按配置顺序返回可用访客源', async () => {
      mockGetAvailableApiSites.mockResolvedValue([
        OTHER_SITE,
        XINLANG_SITE,
        IQIYI_SITE,
        MTZY_SITE,
        BFZY_SITE,
      ]);

      await expect(getGuestSources()).resolves.toEqual([
        MTZY_SITE,
        IQIYI_SITE,
        BFZY_SITE,
        XINLANG_SITE,
      ]);
    });

    it('缺失或禁用的访客源被过滤，不占用顺序位', async () => {
      mockGetAvailableApiSites.mockResolvedValue([IQIYI_SITE, OTHER_SITE]);

      await expect(getGuestSources()).resolves.toEqual([IQIYI_SITE]);
    });

    it('getPrimaryGuestSource 返回优先级最高的访客源', async () => {
      mockGetAvailableApiSites.mockResolvedValue([IQIYI_SITE, MTZY_SITE]);

      await expect(getPrimaryGuestSource()).resolves.toEqual(MTZY_SITE);
      mockGetAvailableApiSites.mockResolvedValue([OTHER_SITE]);
      await expect(getPrimaryGuestSource()).resolves.toBeNull();
    });

    it('管理页配置的访客源集合覆盖默认值', async () => {
      mockGetConfig.mockResolvedValue({
        GuestConfig: { enabled: true, sources: ['bfzy.tv', 'other'] },
      });
      mockGetAvailableApiSites.mockResolvedValue([
        MTZY_SITE,
        IQIYI_SITE,
        BFZY_SITE,
        XINLANG_SITE,
        OTHER_SITE,
      ]);

      await expect(getGuestSources()).resolves.toEqual([BFZY_SITE, OTHER_SITE]);
    });

    it('访客访问关闭时返回空集合', async () => {
      mockGetConfig.mockResolvedValue({
        GuestConfig: { enabled: false, sources: ['mtzy.me'] },
      });
      mockGetAvailableApiSites.mockResolvedValue([MTZY_SITE, IQIYI_SITE]);

      await expect(getGuestSources()).resolves.toEqual([]);
      await expect(getPrimaryGuestSource()).resolves.toBeNull();
    });
  });

  describe('requireGuestAccessOrResponse', () => {
    it('访客模式下放行', async () => {
      mockGetConfig.mockResolvedValue({
        GuestConfig: { enabled: true, sources: [] },
      });

      await expect(requireGuestAccessOrResponse(null)).resolves.toBeNull();
    });

    it('访客访问关闭时对未登录请求返回 401', async () => {
      mockGetConfig.mockResolvedValue({
        GuestConfig: { enabled: false, sources: [] },
      });

      const denied = await requireGuestAccessOrResponse(null);
      expect(denied?.status).toBe(401);
      expect(await denied?.json()).toEqual({
        error: '访客访问已关闭，请登录后使用',
      });
    });

    it('登录用户不受访客开关影响', async () => {
      mockGetConfig.mockResolvedValue({
        GuestConfig: { enabled: false, sources: [] },
      });

      await expect(requireGuestAccessOrResponse('alice')).resolves.toBeNull();
    });
  });

  describe('isSourceAllowedForRequest', () => {
    it('allows guests to access only guest sources', async () => {
      mockGetAvailableApiSites.mockResolvedValue([
        MTZY_SITE,
        IQIYI_SITE,
        BFZY_SITE,
        XINLANG_SITE,
        OTHER_SITE,
      ]);

      await expect(
        isSourceAllowedForRequest(null, MTZY_SITE.key),
      ).resolves.toEqual(MTZY_SITE);
      await expect(
        isSourceAllowedForRequest(null, BFZY_SITE.key),
      ).resolves.toEqual(BFZY_SITE);
      await expect(
        isSourceAllowedForRequest(null, 'other'),
      ).resolves.toBeNull();
      await expect(
        isSourceAllowedForRequest(null, undefined),
      ).resolves.toBeNull();
    });

    it('uses per-user source filtering for logged-in users', async () => {
      mockGetAvailableApiSites.mockImplementation(async (username?: string) =>
        username === 'alice' ? [OTHER_SITE] : [],
      );

      await expect(
        isSourceAllowedForRequest('alice', OTHER_SITE.key),
      ).resolves.toEqual(OTHER_SITE);
      await expect(
        isSourceAllowedForRequest('alice', MTZY_SITE.key),
      ).resolves.toBeNull();
      await expect(
        isSourceAllowedForRequest(null, IQIYI_SITE.key),
      ).resolves.toBeNull();
    });

    it('allows logged-in users to access adult sources but blocks guests', async () => {
      mockGetAvailableApiSites.mockResolvedValue([OTHER_SITE, IQIYI_SITE]);
      mockGetAdultApiSites.mockResolvedValue([ADULT_SITE]);

      await expect(
        isSourceAllowedForRequest('alice', ADULT_SITE.key),
      ).resolves.toEqual(ADULT_SITE);

      await expect(
        isSourceAllowedForRequest(null, ADULT_SITE.key),
      ).resolves.toBeNull();
    });
  });

  describe('resolveAllowedSourceForRequest', () => {
    it('distinguishes regular, adult, and guest sources with isAdult flag', async () => {
      mockGetAvailableApiSites.mockResolvedValue([OTHER_SITE, IQIYI_SITE]);
      mockGetAdultApiSites.mockResolvedValue([ADULT_SITE]);

      await expect(
        resolveAllowedSourceForRequest('alice', OTHER_SITE.key),
      ).resolves.toEqual({ site: OTHER_SITE, isAdult: false });

      await expect(
        resolveAllowedSourceForRequest('alice', ADULT_SITE.key),
      ).resolves.toEqual({ site: ADULT_SITE, isAdult: true });

      await expect(
        resolveAllowedSourceForRequest(null, IQIYI_SITE.key),
      ).resolves.toEqual({ site: IQIYI_SITE, isAdult: false });

      await expect(
        resolveAllowedSourceForRequest(null, ADULT_SITE.key),
      ).resolves.toBeNull();
    });

    it('访客访问关闭时访客任何源都不可访问（登录用户不受影响）', async () => {
      mockGetConfig.mockResolvedValue({
        GuestConfig: { enabled: false, sources: ['mtzy.me'] },
      });
      mockGetAvailableApiSites.mockResolvedValue([MTZY_SITE, IQIYI_SITE]);

      await expect(
        resolveAllowedSourceForRequest(null, MTZY_SITE.key),
      ).resolves.toBeNull();
      await expect(
        resolveAllowedSourceForRequest('alice', MTZY_SITE.key),
      ).resolves.toEqual({ site: MTZY_SITE, isAdult: false });
    });
  });

  describe('checkGuestRateLimit', () => {
    it('本机第一次访问也会执行其他实例触发的限速', async () => {
      const { db } = await import('./db');
      jest.mocked(db.rateWindow).mockResolvedValueOnce(42);
      const response = await checkGuestRateLimit(
        makeRequest('192.0.2.1'),
        'list',
      );
      expect(response?.status).toBe(429);
      expect(response?.headers.get('Retry-After')).toBe('42');
    });

    it('allows requests below the limit and returns a 429 response beyond it', async () => {
      const ip = '9.9.9.9';
      const request = makeRequest(ip);

      // 前 60 次放行
      for (let i = 0; i < 60; i += 1) {
        expect(await checkGuestRateLimit(request, 'detail')).toBeNull();
      }

      // 第 61 次限速
      const limited = await checkGuestRateLimit(request, 'detail');
      expect(limited).not.toBeNull();
      expect(limited?.status).toBe(429);
      expect(limited?.headers.get('Retry-After')).toBeTruthy();

      // 其他 bucket 与其他 IP 不受影响
      expect(await checkGuestRateLimit(request, 'list')).toBeNull();
      expect(
        await checkGuestRateLimit(makeRequest('8.8.8.8'), 'detail'),
      ).toBeNull();
    });
  });
});

export {};
