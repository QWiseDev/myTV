/** @jest-environment node */
import { NextRequest, NextResponse } from 'next/server';

import { POST as logout } from '@/app/api/logout/route';
import { proxy } from '@/proxy';

import {
  generateAuthCookie,
  getAuthInfoFromCookieHeader,
  requireUser,
  setAuthCookie,
} from './auth';
import {
  AUTH_COOKIE_NAME,
  AUTH_UI_COOKIE,
  LEGACY_AUTH_COOKIE_NAME,
  SESSION_MAX_AGE_MS,
  SHARED_AUTH_COOKIE,
  SIGNED_OUT_COOKIE,
} from './auth-cookie';

const env = process.env;
const domain = 'tv.example.com';
beforeEach(() => {
  process.env = {
    ...env,
    AUTH_COOKIE_DOMAIN: '.TV.Example.com',
    PASSWORD: crypto.randomUUID(),
  };
});
afterEach(() => {
  process.env = env;
});

function request(host: string, cookie = '') {
  return new NextRequest('http://localhost:3001/', {
    headers: { host, cookie, 'x-forwarded-proto': 'https' },
  });
}

test.each([domain, 'jp.tv.example.com'])(
  '在 %s 签发共享会话，退出后忽略其他站点残留的旧登录',
  async (host) => {
    const value = await generateAuthCookie('alice');
    const response = setAuthCookie(NextResponse.json({}), request(host), value);
    expect(response.cookies.get(SHARED_AUTH_COOKIE)).toMatchObject({
      domain,
      secure: true,
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      value,
    });
    const uiCookie = response.cookies.get(AUTH_UI_COOKIE);
    expect(uiCookie).toMatchObject({
      domain,
      secure: true,
      httpOnly: false,
      path: '/',
      sameSite: 'lax',
    });
    const parsedUi = JSON.parse(uiCookie!.value);
    expect(parsedUi.username).toBe('alice');
    expect(parsedUi.shared).toBe(true);
    expect(parsedUi.signature).toBeUndefined();
    const legacy = `user_auth=${encodeURIComponent(await generateAuthCookie('bob'))}`;
    const mixed = `${legacy}; ${SHARED_AUTH_COOKIE}=${encodeURIComponent(value)}`;
    expect(getAuthInfoFromCookieHeader(mixed)?.username).toBe('alice');
    const sibling = request('v.tv.example.com', mixed);
    expect((await requireUser(sibling)).authInfo?.username).toBe('alice');
    const cleanup = await proxy(sibling);
    expect(cleanup.cookies.get(AUTH_COOKIE_NAME)?.value).toBe('');
    expect(cleanup.cookies.get(SHARED_AUTH_COOKIE)).toBeUndefined();
    const out = await logout(sibling);
    expect(out.cookies.get(SHARED_AUTH_COOKIE)).toMatchObject({
      domain,
      value: '',
      expires: new Date(0),
    });
    expect(out.cookies.get(SIGNED_OUT_COOKIE)).toMatchObject({
      domain,
      value: '1',
    });
    const loggedOut = `${legacy}; ${SIGNED_OUT_COOKIE}=1`;
    expect(getAuthInfoFromCookieHeader(loggedOut)).toBeNull();
    expect((await requireUser(request(host, loggedOut))).response?.status).toBe(
      401,
    );
    expect(
      (await proxy(request(host, loggedOut))).cookies.get(SHARED_AUTH_COOKIE)
        ?.value,
    ).toBe('');
  },
);

test.each([AUTH_COOKIE_NAME, LEGACY_AUTH_COOKIE_NAME])(
  '迁移已验签的 %s 并保留原会话过期时间',
  async (name) => {
    const value = await generateAuthCookie('alice');
    const response = await proxy(
      request(domain, `${name}=${encodeURIComponent(value)}`),
    );
    const shared = response.cookies.get(SHARED_AUTH_COOKIE);
    expect(shared?.value).toBe(value);
    expect(shared?.expires).toEqual(
      new Date(JSON.parse(value).timestamp + SESSION_MAX_AGE_MS),
    );
    expect(response.cookies.get(name)?.value).toBe('');
    const invalid = await proxy(request(domain, `${name}=invalid`));
    expect(invalid.cookies.get(SHARED_AUTH_COOKIE)?.value).toBe('');
  },
);

test('域名边界、非 HTTPS 与未配置环境使用独立 Cookie', () => {
  const hosts = [
    request('nottv.example.com'),
    request('tv.example.com.other.org'),
    new NextRequest('http://tv.example.com/'),
  ];
  for (const req of hosts) {
    const res = setAuthCookie(NextResponse.json({}), req, 'local');
    expect(res.cookies.get(AUTH_COOKIE_NAME)?.domain).toBeUndefined();
    expect(res.cookies.get(SHARED_AUTH_COOKIE)).toBeUndefined();
  }
  delete process.env.AUTH_COOKIE_DOMAIN;
  const res = setAuthCookie(NextResponse.json({}), request(domain), 'local');
  expect(res.cookies.get(AUTH_COOKIE_NAME)?.value).toBe('local');
  expect(res.cookies.get(SHARED_AUTH_COOKIE)).toBeUndefined();
});
