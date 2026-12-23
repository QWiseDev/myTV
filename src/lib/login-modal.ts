'use client';

import {
  AUTH_COOKIE_NAME,
  AUTH_UI_COOKIE,
  browserCookieDomain,
  LEGACY_AUTH_COOKIE_NAME,
  SESSION_MAX_AGE_MS,
  SHARED_AUTH_COOKIE,
  SIGNED_OUT_COOKIE,
} from './auth-cookie';

/**
 * 全局登录弹窗事件。
 *
 * 与 /login 页面并存：直接访问登录页时仍走完整页面，站内触发登录
 * （访客点击登录、401 会话失效等）则通过该事件弹出爱奇艺式登录弹窗。
 */
export const OPEN_LOGIN_MODAL_EVENT = 'open-login-modal';
export const AUTH_STATE_CHANGED_EVENT = 'auth-state-changed';

const AUTH_COOKIE_NAMES = [
  AUTH_UI_COOKIE,
  AUTH_COOKIE_NAME,
  LEGACY_AUTH_COOKIE_NAME,
  SHARED_AUTH_COOKIE,
] as const;

/** 触发全局登录弹窗（可在任意组件与非 React 模块中调用） */
export function openLoginModal(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_LOGIN_MODAL_EVENT));
  }
}

/** 浏览器端是否存在认证 Cookie（含已失效或无法解析的残留值） */
export function hasBrowserAuthCookie(): boolean {
  return readBrowserCookies(AUTH_COOKIE_NAMES).length > 0;
}

function readBrowserCookies(names: readonly string[]): string[] {
  if (typeof document === 'undefined') return [];

  return document.cookie
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const separator = part.indexOf('=');
      return (
        separator > 0 &&
        separator < part.length - 1 &&
        names.includes(part.slice(0, separator).trim())
      );
    });
}

/** 在浏览器内比较请求前后的会话，忽略偏好设置等其他 Cookie。 */
export function getBrowserAuthCookieSnapshot(): string {
  return readBrowserCookies([...AUTH_COOKIE_NAMES, SIGNED_OUT_COOKIE])
    .sort()
    .join(';');
}

/** 清除浏览器端残留的登录 Cookie，并通知客户端登录态监听者同步刷新 */
export function clearBrowserAuthCookies(): void {
  if (typeof document !== 'undefined') {
    const domain = browserCookieDomain();
    if (domain && hasBrowserAuthCookie()) {
      const scope = `Domain=${domain}; Path=/; Secure; SameSite=Lax`;
      document.cookie = `${AUTH_UI_COOKIE}=; Max-Age=0; ${scope}`;
      document.cookie = `${SHARED_AUTH_COOKIE}=; Max-Age=0; ${scope}`;
      document.cookie = `${SIGNED_OUT_COOKIE}=1; Max-Age=${SESSION_MAX_AGE_MS / 1000}; ${scope}`;
    }
    for (const name of AUTH_COOKIE_NAMES) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_STATE_CHANGED_EVENT));
  }
}
