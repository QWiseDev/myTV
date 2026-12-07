'use client';

import { useEffect } from 'react';

import { preloadPlayerModules } from '@/lib/media/artplayer-loader';

type IdleWindow = Window & {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout?: number },
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
};

type NetworkNavigator = Navigator & {
  connection?: {
    saveData?: boolean;
  };
};

/** 保留常量导出以兼容既有测试与外部引用 */
export const PLAY_ROUTE_PREFETCH_TTL_MS = 25_000;

interface PrefetchableRouter {
  prefetch?: (href: string) => void;
}

let hasPreloadedModules = false;

export function resetPrefetchPlayRouteForTests(): void {
  hasPreloadedModules = false;
}

/**
 * 仅预加载 Artplayer / hls.js / 弹幕等纯静态 JS 分包（由 artplayer-loader 单例去重），
 * 不再向动态 SSR 路由 `/play` 发送 `router.prefetch('/play')`，彻底消除全站每 25s 的无效 RSC 往返。
 */
export function triggerPlayRoutePrefetch(
  _router?: PrefetchableRouter | null,
): void {
  if (typeof window === 'undefined') {
    return;
  }

  const nav = navigator as NetworkNavigator;
  if (nav.connection?.saveData) {
    return;
  }

  if (hasPreloadedModules) {
    return;
  }
  hasPreloadedModules = true;
  preloadPlayerModules();
}

/**
 * 在页面挂载后于浏览器空闲期预热播放器静态运行时分包（0 服务端请求）。
 */
export function usePrefetchPlayRoute(enabled = true): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }

    const nav = navigator as NetworkNavigator;
    if (nav.connection?.saveData) {
      return;
    }

    if (hasPreloadedModules) {
      return;
    }

    const runPrefetch = () => {
      triggerPlayRoutePrefetch();
    };

    const idleWin = window as IdleWindow;
    if (typeof idleWin.requestIdleCallback === 'function') {
      const handle = idleWin.requestIdleCallback(runPrefetch, {
        timeout: 300,
      });
      return () => {
        idleWin.cancelIdleCallback?.(handle);
      };
    }

    const timer = window.setTimeout(runPrefetch, 150);
    return () => {
      window.clearTimeout(timer);
    };
  }, [enabled]);
}
