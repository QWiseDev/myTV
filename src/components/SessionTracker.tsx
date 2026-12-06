'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { LAST_RECORDED_LOGIN_STORAGE_KEY } from '@/lib/auth-client';
import { AUTH_STATE_CHANGED_EVENT } from '@/lib/login-modal';

const SKIP_SESSION_TRACK_PATHS = new Set(['/login', '/register', '/warning']);
const SESSION_TIMEOUT_MS = 4 * 60 * 60 * 1000;

/**
 * 会话追踪组件：
 * 检测有效登录态恢复并节流记录登入时间（与登录页/弹窗共用 lastRecordedLogin 节流键）。
 */
export function SessionTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (SKIP_SESSION_TRACK_PATHS.has(pathname)) {
      return undefined;
    }

    let cancelled = false;
    let visibilityTimer: ReturnType<typeof setTimeout> | null = null;

    const checkSessionResume = async () => {
      try {
        if (cancelled) return;
        const authInfo = getAuthInfoFromBrowserCookie();
        if (!authInfo?.username) {
          return;
        }

        const lastRecordedLogin = localStorage.getItem(
          LAST_RECORDED_LOGIN_STORAGE_KEY,
        );
        const now = Date.now();
        const parsedLast = lastRecordedLogin ? Number(lastRecordedLogin) : NaN;
        const shouldRecordLogin =
          !Number.isFinite(parsedLast) || now - parsedLast > SESSION_TIMEOUT_MS;

        if (!shouldRecordLogin) {
          return;
        }

        const response = await fetch('/api/user/my-stats', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ loginTime: now }),
        });

        if (!cancelled && response.ok) {
          localStorage.setItem(LAST_RECORDED_LOGIN_STORAGE_KEY, String(now));
        } else if (!cancelled && !response.ok) {
          console.warn('会话恢复登入时间记录失败:', response.status);
        }
      } catch (error) {
        if (!cancelled) {
          console.error('会话检测失败:', error);
        }
      }
    };

    void checkSessionResume();

    const handleVisibilityChange = () => {
      if (document.hidden) return;
      if (visibilityTimer) {
        clearTimeout(visibilityTimer);
      }
      visibilityTimer = setTimeout(() => {
        visibilityTimer = null;
        void checkSessionResume();
      }, 1000);
    };

    const handleAuthChanged = () => {
      void checkSessionResume();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener(AUTH_STATE_CHANGED_EVENT, handleAuthChanged);

    return () => {
      cancelled = true;
      if (visibilityTimer) {
        clearTimeout(visibilityTimer);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener(AUTH_STATE_CHANGED_EVENT, handleAuthChanged);
    };
  }, [pathname]);

  return null;
}
