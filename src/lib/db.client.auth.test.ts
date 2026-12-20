/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://jp.tv.example.com/"}
 */
import { SHARED_AUTH_COOKIE, SIGNED_OUT_COOKIE } from './auth-cookie';
import { fetchWithAuth } from './db.client/core';
import { OPEN_LOGIN_MODAL_EVENT } from './login-modal';

const sharedScope = 'Domain=tv.example.com; Path=/; Secure';
const openLogin = jest.fn();
let domainMarker: HTMLScriptElement;

beforeEach(() => {
  domainMarker = document.createElement('script');
  domainMarker.dataset.authDomain = 'tv.example.com';
  document.head.appendChild(domainMarker);
  document.cookie = `${SHARED_AUTH_COOKIE}=original-session; ${sharedScope}`;
  openLogin.mockClear();
  window.addEventListener(OPEN_LOGIN_MODAL_EVENT, openLogin);
});

afterEach(() => {
  domainMarker.remove();
  for (const name of [SHARED_AUTH_COOKIE, SIGNED_OUT_COOKIE]) {
    document.cookie = `${name}=; Max-Age=0; ${sharedScope}`;
  }
  document.cookie = 'theme=; Max-Age=0; Path=/';
  window.removeEventListener(OPEN_LOGIN_MODAL_EVENT, openLogin);
  jest.restoreAllMocks();
});

test('旧请求的 401 保留刚建立的新会话', async () => {
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(new Response(null, { status: 401 }));

  const pending = fetchWithAuth('/api/favorites');
  document.cookie = `${SHARED_AUTH_COOKIE}=new-session; ${sharedScope}`;

  await expect(pending).rejects.toMatchObject({ isAuthError: true });
  expect(document.cookie).toContain(`${SHARED_AUTH_COOKIE}=new-session`);
  expect(openLogin).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('当前会话失效时清理共享 Cookie 并提示重新登录', async () => {
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(new Response(null, { status: 401 }));

  const pending = fetchWithAuth('/api/favorites');
  document.cookie = 'theme=dark; Path=/';

  await expect(pending).rejects.toMatchObject({ isAuthError: true });
  expect(document.cookie).not.toContain(`${SHARED_AUTH_COOKIE}=`);
  expect(document.cookie).toContain(`${SIGNED_OUT_COOKIE}=1`);
  expect(openLogin).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
