/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://jp.tv.example.com/"}
 */
import {
  SHARED_AUTH_COOKIE,
  sharesLoginWith,
  SIGNED_OUT_COOKIE,
} from './auth-cookie';
import { clearBrowserAuthCookies, hasBrowserAuthCookie } from './login-modal';

test('已登录时只对共享域内 HTTPS 线路跳过重新登录提示，清理时覆盖共享域', () => {
  const marker = document.createElement('script');
  marker.dataset.authDomain = 'tv.example.com';
  document.head.appendChild(marker);
  try {
    expect(sharesLoginWith('https://tv.example.com')).toBe(false);
    document.cookie = `${SHARED_AUTH_COOKIE}=test; Domain=tv.example.com; Secure; Path=/`;
    expect(hasBrowserAuthCookie()).toBe(true);
    expect(sharesLoginWith('https://tv.example.com')).toBe(true);
    expect(sharesLoginWith('https://v.tv.example.com')).toBe(true);
    expect(sharesLoginWith('https://othertv.example.com')).toBe(false);
    expect(sharesLoginWith('http://v.tv.example.com')).toBe(false);
    clearBrowserAuthCookies();
    expect(hasBrowserAuthCookie()).toBe(false);
    expect(document.cookie).toContain(`${SIGNED_OUT_COOKIE}=1`);
  } finally {
    marker.remove();
    for (const name of [SHARED_AUTH_COOKIE, SIGNED_OUT_COOKIE]) {
      document.cookie = `${name}=; Domain=tv.example.com; Path=/; Secure; Max-Age=0`;
    }
  }
});
