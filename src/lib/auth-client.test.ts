import {
  LAST_RECORDED_LOGIN_STORAGE_KEY,
  recordLoginStat,
  sanitizeRedirectPath,
  submitLogin,
  submitRegister,
} from './auth-client';

describe('auth-client', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it.each([
    [null, '/'],
    ['', '/'],
    ['https://evil.com/phish', '/'],
    ['//evil.com/path', '/'],
    ['/\\evil.com', '/'],
    ['/play\r\nSet-Cookie: a=1', '/'],
    ['javascript:alert(1)', '/'],
    ['/play?source=s1&id=1', '/play?source=s1&id=1'],
    ['  /history?tab=favorites  ', '/history?tab=favorites'],
  ])('sanitizeRedirectPath(%p) -> %p', (input, expected) => {
    expect(sanitizeRedirectPath(input)).toBe(expected);
  });

  it('recordLoginStat writes localStorage throttle key and sends keepalive PUT', () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true });
    global.fetch = mockFetch as unknown as typeof fetch;

    recordLoginStat(1700000000000);

    expect(localStorage.getItem(LAST_RECORDED_LOGIN_STORAGE_KEY)).toBe(
      '1700000000000',
    );
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/user/my-stats',
      expect.objectContaining({
        method: 'PUT',
        keepalive: true,
      }),
    );
  });

  it('submitLogin & submitRegister normalize server errors', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({}),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ error: '注册过于频繁，请稍后再试' }),
      }) as unknown as typeof fetch;

    await expect(
      submitLogin({ username: 'u', password: 'p' }),
    ).resolves.toEqual({ ok: false, error: '密码错误' });

    await expect(
      submitRegister({ username: 'u', password: 'p', confirmPassword: 'p' }),
    ).resolves.toEqual({ ok: false, error: '注册过于频繁，请稍后再试' });
  });
});
