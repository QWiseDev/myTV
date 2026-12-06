'use client';

import { useEffect, useState } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { AUTH_STATE_CHANGED_EVENT } from '@/lib/login-modal';

export interface BrowserAuthInfo {
  username?: string;
  role?: 'owner' | 'admin' | 'user';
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
  const [authInfo, setAuthInfo] = useState<BrowserAuthInfo | null>(null);

  useEffect(() => {
    if (disabled || typeof window === 'undefined') {
      setAuthInfo(null);
      return undefined;
    }

    const syncAuth = () => {
      setAuthInfo(getAuthInfoFromBrowserCookie());
    };

    syncAuth();
    window.addEventListener(AUTH_STATE_CHANGED_EVENT, syncAuth);
    return () => {
      window.removeEventListener(AUTH_STATE_CHANGED_EVENT, syncAuth);
    };
  }, [disabled]);

  return authInfo;
}
