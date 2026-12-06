'use client';

import { useEffect, useState } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { AUTH_STATE_CHANGED_EVENT } from '@/lib/login-modal';

/**
 * 客户端登录态判定：cookie 中含有效未过期的 username 即视为已登录，
 * 同步响应服务端 initialLoggedIn 变更与浏览器侧登录态变化事件，防止 UI 分裂。
 */
export function useIsLoggedIn(initialLoggedIn = false): boolean {
  const [loggedIn, setLoggedIn] = useState(initialLoggedIn);

  useEffect(() => {
    const syncAuthState = () => {
      setLoggedIn(Boolean(getAuthInfoFromBrowserCookie()?.username));
    };

    syncAuthState();
    window.addEventListener(AUTH_STATE_CHANGED_EVENT, syncAuthState);
    return () => {
      window.removeEventListener(AUTH_STATE_CHANGED_EVENT, syncAuthState);
    };
  }, [initialLoggedIn]);

  return loggedIn;
}
