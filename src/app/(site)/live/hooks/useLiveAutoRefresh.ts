import { useEffect, useRef, useState } from 'react';

/**
 * 直播源自动刷新配置与定时器管理（配置持久化至 localStorage）。
 */
export function useLiveAutoRefresh(onRefresh: () => void) {
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('live-auto-refresh-enabled');
      return saved ? Boolean(JSON.parse(saved)) : false;
    }
    return false;
  });

  const [autoRefreshInterval, setAutoRefreshInterval] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('live-auto-refresh-interval');
      return saved ? parseInt(saved, 10) : 30;
    }
    return 30;
  });

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const onRefreshRef = useRef(onRefresh);
  useEffect(() => {
    onRefreshRef.current = onRefresh;
  });

  // 监听自动刷新设置变化
  useEffect(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    if (autoRefreshEnabled) {
      const intervalMs = autoRefreshInterval * 60 * 1000;
      timerRef.current = setInterval(() => {
        onRefreshRef.current();
      }, intervalMs);
    }

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [autoRefreshEnabled, autoRefreshInterval]);

  // 持久化配置到 localStorage
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(
        'live-auto-refresh-enabled',
        JSON.stringify(autoRefreshEnabled),
      );
    }
  }, [autoRefreshEnabled]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(
        'live-auto-refresh-interval',
        autoRefreshInterval.toString(),
      );
    }
  }, [autoRefreshInterval]);

  return {
    autoRefreshEnabled,
    setAutoRefreshEnabled,
    autoRefreshInterval,
    setAutoRefreshInterval,
  };
}
