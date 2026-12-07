'use client';

import { useSyncExternalStore } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { AUTH_STATE_CHANGED_EVENT } from '@/lib/login-modal';

export interface BrowserAuthInfo {
  username?: string;
  role?: 'owner' | 'admin' | 'user';
}

const subscribeNoop = () => () => undefined;
let cachedAuthInfo: BrowserAuthInfo | null = null;

function subscribeAuthState(listener: () => void) {
  if (typeof window === 'undefined') {
    return () => undefined;
  }
  window.addEventListener(AUTH_STATE_CHANGED_EVENT, listener);
  return () => {
    window.removeEventListener(AUTH_STATE_CHANGED_EVENT, listener);
  };
}

function getAuthSnapshot(): BrowserAuthInfo | null {
  if (typeof window === 'undefined') return null;
  const next = getAuthInfoFromBrowserCookie();
  if (next === null) {
    cachedAuthInfo = null;
    return null;
  }
  if (
    cachedAuthInfo &&
    cachedAuthInfo.username === next.username &&
    cachedAuthInfo.role === next.role
  ) {
    return cachedAuthInfo;
  }
  cachedAuthInfo = next;
  return cachedAuthInfo;
}

function getServerAuthSnapshot(): BrowserAuthInfo | null {
  return null;
}

/**
 * 客户端认证信息单源 Hook：
 * 统一从浏览器 cookie 读取用户信息并响应 AUTH_STATE_CHANGED_EVENT，
 * 避免各组件重复手写 cookie 解析与事件监听。
 */
export function useBrowserAuthInfo(options?: {
  disabled?: boolean;
}): BrowserAuthInfo | null {
  const disabled = options?.disabled === true;
  const authInfo = useSyncExternalStore(
    disabled ? subscribeNoop : subscribeAuthState,
    disabled ? getServerAuthSnapshot : getAuthSnapshot,
    getServerAuthSnapshot,
  );

  return disabled ? null : authInfo;
}
