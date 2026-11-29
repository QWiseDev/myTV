'use client';

import { useEffect, useState } from 'react';

/**
 * 读取服务端访客访问开关（/api/server-config，middleware 白名单），
 * 供登录页/注册页决定是否显示「游客访问」入口；默认 false 防关闭态误显示。
 */
export function useGuestEnabled(): boolean {
  const [guestEnabled, setGuestEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/server-config', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { GuestEnabled?: boolean };
        if (!cancelled) {
          setGuestEnabled(data.GuestEnabled === true);
        }
      } catch {
        // 获取失败不显示游客入口
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return guestEnabled;
}
