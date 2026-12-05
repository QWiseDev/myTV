'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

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

/** 对齐 next.config.js experimental.staleTimes.dynamic (30s)，留 5s 裕量避免路由缓存过期后丢 loading.tsx */
export const PLAY_ROUTE_PREFETCH_TTL_MS = 25_000;

interface PrefetchableRouter {
  prefetch?: (href: string) => void;
}

let lastPrefetchedPlayRouteAt = 0;

export function resetPrefetchPlayRouteForTests(): void {
  lastPrefetchedPlayRouteAt = 0;
}

/**
 * 按 TTL 节流触发一次 `/play` 路由与 loading 边界预取，
 * 供悬停/按下卡片或轮播时第一时间抢跑，确保 6KB 的 loading.tsx 在点击前已入缓存。
 */
export function triggerPlayRoutePrefetch(
  router?: PrefetchableRouter | null,
): void {
  if (!router || typeof window === 'undefined') {
    return;
  }

  const nav = navigator as NetworkNavigator;
  if (nav.connection?.saveData) {
    return;
  }

  const current = Date.now();
  if (
    lastPrefetchedPlayRouteAt > 0 &&
    current - lastPrefetchedPlayRouteAt < PLAY_ROUTE_PREFETCH_TTL_MS
  ) {
    return;
  }

  lastPrefetchedPlayRouteAt = current;
  try {
    router.prefetch?.('/play');
  } catch {
    // ignore prefetch failure
  }
}

/**
 * 在页面挂载后尽快预取 `/play` 路由分包与 loading 边界：
 * 所有影片共用同一套 `/play` JS bundle 与 loading.tsx，按动态路由缓存周期保活预取，
 * 避免首次登录刚进首页或停留超 30s 后点击卡片未命中 loading 边界而卡在原页。
 */
export function usePrefetchPlayRoute(enabled = true): void {
  const router = useRouter();

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }

    const nav = navigator as NetworkNavigator;
    if (nav.connection?.saveData) {
      return;
    }

    const now = Date.now();
    if (
      lastPrefetchedPlayRouteAt > 0 &&
      now - lastPrefetchedPlayRouteAt < PLAY_ROUTE_PREFETCH_TTL_MS
    ) {
      return;
    }

    const runPrefetch = () => {
      triggerPlayRoutePrefetch(router);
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
  }, [enabled, router]);
}
