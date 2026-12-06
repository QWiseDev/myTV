'use client';

import { useEffect, useState } from 'react';

export interface PublicAuthConfig {
  guestEnabled: boolean;
  allowRegister: boolean;
  storageType: string;
  loaded: boolean;
}

const DEFAULT_PUBLIC_AUTH_CONFIG: PublicAuthConfig = {
  guestEnabled: false,
  allowRegister: true,
  storageType: 'redis',
  loaded: false,
};

/**
 * 读取服务端公开鉴权配置（/api/server-config，middleware 白名单）：
 * 供登录页/注册页决定是否显示「游客访问」与开放注册状态。
 */
export function usePublicAuthConfig(): PublicAuthConfig {
  const [config, setConfig] = useState<PublicAuthConfig>(
    DEFAULT_PUBLIC_AUTH_CONFIG,
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/server-config', { cache: 'no-store' });
        if (!res.ok) {
          if (!cancelled) {
            setConfig((prev) => ({ ...prev, loaded: true }));
          }
          return;
        }
        const data = (await res.json()) as {
          GuestEnabled?: boolean;
          AllowRegister?: boolean;
          StorageType?: string;
        };
        if (!cancelled) {
          setConfig({
            guestEnabled: data.GuestEnabled === true,
            allowRegister: data.AllowRegister !== false,
            storageType: data.StorageType || 'redis',
            loaded: true,
          });
        }
      } catch {
        if (!cancelled) {
          setConfig((prev) => ({ ...prev, loaded: true }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return config;
}

/**
 * 读取服务端访客访问开关（兼容原调用方；默认 false 防关闭态误显示）。
 */
export function useGuestEnabled(): boolean {
  return usePublicAuthConfig().guestEnabled;
}
