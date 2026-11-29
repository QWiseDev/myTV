/**
 * @jest-environment node
 */

import {
  SessionRevokedError,
  UserBannedError,
  UserNotFoundError,
} from '@/lib/user-access';

const mockGetAuthInfoFromCookie = jest.fn();
const mockGetAuthInfoFromCookieHeader = jest.fn();
const mockVerifyAuthInfo = jest.fn();
const mockResolveUserAccess = jest.fn();
const mockIsGuestModeEnabled = jest.fn();

jest.mock('@/lib/auth', () => ({
  // 惰性引用：jest.mock 工厂在模块初始化阶段执行，须等测试体运行时才能拿到 mock 实例
  getAuthInfoFromCookie: (...args: unknown[]) =>
    mockGetAuthInfoFromCookie(...args),
  getAuthInfoFromCookieHeader: (...args: unknown[]) =>
    mockGetAuthInfoFromCookieHeader(...args),
  verifyAuthInfo: (...args: unknown[]) => mockVerifyAuthInfo(...args),
}));

jest.mock('@/lib/db', () => ({ db: {} }));

jest.mock('@/lib/user-access', () => ({
  // 错误类须用真实实现，guest-access.server 用 instanceof 判定封禁/删除/吊销
  ...jest.requireActual('@/lib/user-access'),
  resolveUserAccess: (...args: unknown[]) => mockResolveUserAccess(...args),
}));

jest.mock('@/lib/guest-source', () => ({
  isGuestModeEnabled: (...args: unknown[]) => mockIsGuestModeEnabled(...args),
}));

import {
  buildPathWithQuery,
  resolveActiveRequestUser,
  resolveAuthenticatedUserFromCookieHeader,
  shouldRedirectGuestToLogin,
} from './guest-access.server';

describe('guest-access.server（访客页面 SSR 守卫）', () => {
  beforeEach(() => {
    mockGetAuthInfoFromCookie.mockReset();
    mockGetAuthInfoFromCookieHeader.mockReset();
    mockVerifyAuthInfo.mockReset();
    mockResolveUserAccess.mockReset();
    mockIsGuestModeEnabled.mockReset().mockResolvedValue(true);
  });

  describe('resolveAuthenticatedUserFromCookieHeader', () => {
    it('无 cookie 返回 null', async () => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue(null);

      await expect(
        resolveAuthenticatedUserFromCookieHeader(null),
      ).resolves.toBeNull();
      await expect(
        resolveAuthenticatedUserFromCookieHeader('other=1'),
      ).resolves.toBeNull();
      expect(mockVerifyAuthInfo).not.toHaveBeenCalled();
    });

    it('签名有效且用户状态正常时返回用户名', async () => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue({
        username: 'alice',
        timestamp: 123,
      });
      mockVerifyAuthInfo.mockResolvedValue({
        username: 'alice',
        timestamp: 123,
      });
      mockResolveUserAccess.mockResolvedValue({ role: 'user' });

      await expect(
        resolveAuthenticatedUserFromCookieHeader('user_auth=xxx'),
      ).resolves.toEqual({ username: 'alice' });
    });

    it('验签失败按访客处理', async () => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue({
        username: 'alice',
      });
      mockVerifyAuthInfo.mockResolvedValue(null);

      await expect(
        resolveAuthenticatedUserFromCookieHeader('user_auth=xxx'),
      ).resolves.toBeNull();
    });

    it.each([
      ['用户已删除', new UserNotFoundError('gone')],
      ['用户被封禁', new UserBannedError('banned')],
      ['会话已吊销', new SessionRevokedError('revoked')],
    ])('%s时按访客处理', async (_label, error) => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue({
        username: 'alice',
        timestamp: 123,
      });
      mockVerifyAuthInfo.mockResolvedValue({
        username: 'alice',
        timestamp: 123,
      });
      mockResolveUserAccess.mockRejectedValue(error);

      await expect(
        resolveAuthenticatedUserFromCookieHeader('user_auth=xxx'),
      ).resolves.toBeNull();
    });

    it('用户状态检查出现非预期异常时沿用签名结果', async () => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue({
        username: 'alice',
        timestamp: 123,
      });
      mockVerifyAuthInfo.mockResolvedValue({
        username: 'alice',
        timestamp: 123,
      });
      mockResolveUserAccess.mockRejectedValue(new Error('redis down'));

      await expect(
        resolveAuthenticatedUserFromCookieHeader('user_auth=xxx'),
      ).resolves.toEqual({ username: 'alice' });
    });
  });

  describe('resolveActiveRequestUser', () => {
    it('NextRequest 有效登录返回用户名，被封禁/吊销按访客（null）处理', async () => {
      const nextLikeReq = {
        cookies: { get: jest.fn() },
        headers: new Headers(),
      } as unknown as Request;
      mockGetAuthInfoFromCookie.mockReturnValue({
        username: 'alice',
        timestamp: 123,
      });
      mockVerifyAuthInfo.mockResolvedValue({
        username: 'alice',
        timestamp: 123,
      });
      mockResolveUserAccess.mockResolvedValueOnce({ role: 'user' });

      await expect(resolveActiveRequestUser(nextLikeReq)).resolves.toEqual({
        username: 'alice',
      });

      mockResolveUserAccess.mockRejectedValueOnce(new UserBannedError());
      await expect(resolveActiveRequestUser(nextLikeReq)).resolves.toBeNull();
    });

    it('标准 Request 从 cookie header 解析并联动封禁校验', async () => {
      const stdReq = new Request('http://localhost/api/danmaku', {
        headers: { cookie: 'user_auth=xxx' },
      });
      mockGetAuthInfoFromCookieHeader.mockReturnValue({
        username: 'bob',
        timestamp: 456,
      });
      mockVerifyAuthInfo.mockResolvedValue({
        username: 'bob',
        timestamp: 456,
      });
      mockResolveUserAccess.mockRejectedValueOnce(new SessionRevokedError());

      await expect(resolveActiveRequestUser(stdReq)).resolves.toBeNull();
      expect(mockGetAuthInfoFromCookieHeader).toHaveBeenCalledWith(
        'user_auth=xxx',
      );
    });
  });

  describe('shouldRedirectGuestToLogin', () => {
    it('有效登录用户不重定向（访客开关关闭也不影响）', async () => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue({
        username: 'alice',
        timestamp: 123,
      });
      mockVerifyAuthInfo.mockResolvedValue({
        username: 'alice',
        timestamp: 123,
      });
      mockResolveUserAccess.mockResolvedValue({ role: 'user' });
      mockIsGuestModeEnabled.mockResolvedValue(false);

      await expect(shouldRedirectGuestToLogin('user_auth=xxx')).resolves.toBe(
        false,
      );
      expect(mockIsGuestModeEnabled).not.toHaveBeenCalled();
    });

    it('访客 + 访客访问开启 → 不重定向', async () => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue(null);
      mockIsGuestModeEnabled.mockResolvedValue(true);

      await expect(shouldRedirectGuestToLogin(null)).resolves.toBe(false);
    });

    it('访客 + 访客访问关闭 → 重定向登录页', async () => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue(null);
      mockIsGuestModeEnabled.mockResolvedValue(false);

      await expect(shouldRedirectGuestToLogin(null)).resolves.toBe(true);
    });

    it('伪造/过期 cookie + 访客访问关闭 → 重定向登录页', async () => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue({
        username: 'alice',
      });
      mockVerifyAuthInfo.mockResolvedValue(null);
      mockIsGuestModeEnabled.mockResolvedValue(false);

      await expect(shouldRedirectGuestToLogin('user_auth=fake')).resolves.toBe(
        true,
      );
    });

    it('被封禁用户视同访客：访客访问关闭时重定向', async () => {
      mockGetAuthInfoFromCookieHeader.mockReturnValue({
        username: 'alice',
        timestamp: 123,
      });
      mockVerifyAuthInfo.mockResolvedValue({
        username: 'alice',
        timestamp: 123,
      });
      mockResolveUserAccess.mockRejectedValue(new UserBannedError('banned'));
      mockIsGuestModeEnabled.mockResolvedValue(false);

      await expect(shouldRedirectGuestToLogin('user_auth=xxx')).resolves.toBe(
        true,
      );
    });
  });

  describe('buildPathWithQuery', () => {
    it('无查询参数时返回原路径', () => {
      expect(buildPathWithQuery('/play', {})).toBe('/play');
      expect(buildPathWithQuery('/search', { wd: undefined })).toBe('/search');
    });

    it('还原字符串与数组查询参数', () => {
      expect(buildPathWithQuery('/play', { source: 'mtzy.me', id: '1' })).toBe(
        '/play?source=mtzy.me&id=1',
      );
      expect(
        buildPathWithQuery('/search', { wd: '三体', tag: ['a', 'b'] }),
      ).toBe('/search?wd=%E4%B8%89%E4%BD%93&tag=a&tag=b');
    });
  });
});
