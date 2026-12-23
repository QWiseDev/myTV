/** @jest-environment node */

import { NextRequest } from 'next/server';

const mockGetConfig = jest.fn();

jest.mock('@/lib/config', () => ({
  getConfig: mockGetConfig,
}));

describe('GET /api/me', () => {
  const prevPassword = process.env.PASSWORD;
  const prevUsername = process.env.USERNAME;
  let GET: typeof import('./route').GET;
  let generateAuthCookie: typeof import('@/lib/auth').generateAuthCookie;

  beforeAll(async () => {
    ({ GET } = await import('./route'));
    ({ generateAuthCookie } = await import('@/lib/auth'));
  });

  beforeEach(() => {
    process.env.PASSWORD = 'me-route-secret';
    process.env.USERNAME = 'owner-user';
    mockGetConfig.mockReset().mockResolvedValue({
      UserConfig: {
        AllowRegister: true,
        Users: [
          { username: 'alice', role: 'user', banned: false },
          { username: 'banned-user', role: 'user', banned: true },
        ],
      },
    });
  });

  afterAll(() => {
    if (prevPassword === undefined) delete process.env.PASSWORD;
    else process.env.PASSWORD = prevPassword;
    if (prevUsername === undefined) delete process.env.USERNAME;
    else process.env.USERNAME = prevUsername;
  });

  it('未登录请求返回 authenticated: false', async () => {
    const req = new NextRequest('http://localhost/api/me');
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ authenticated: false });
  });

  it('有效 HttpOnly 会话 Cookie 返回已验签身份与角色', async () => {
    const cookie = await generateAuthCookie('alice', 'user');
    const req = new NextRequest('http://localhost/api/me', {
      headers: { cookie: `user_auth=${encodeURIComponent(cookie)}` },
    });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      authenticated: true,
      username: 'alice',
      role: 'user',
    });
    expect(body.signature).toBeUndefined();
  });

  it('被封禁用户返回 authenticated: false 并清理残留 Cookie', async () => {
    const cookie = await generateAuthCookie('banned-user', 'user');
    const req = new NextRequest('http://localhost/api/me', {
      headers: { cookie: `user_auth=${encodeURIComponent(cookie)}` },
    });
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ authenticated: false });
    expect(res.cookies.get('user_auth')?.value).toBe('');
    expect(res.cookies.get('mytv_auth_ui')?.value).toBe('');
  });
});
