import { useCallback, useEffect, useRef, useState } from 'react';

import type { NetDiskResults } from '@/app/play/types';

interface UseNetdiskSearchReturn {
  netdiskResults: NetDiskResults | null;
  netdiskLoading: boolean;
  netdiskError: string | null;
  netdiskTotal: number;
  handleNetDiskSearch: (query: string) => Promise<void>;
}

export const useNetdiskSearch = (): UseNetdiskSearchReturn => {
  const [netdiskResults, setNetdiskResults] = useState<NetDiskResults | null>(
    null,
  );
  const [netdiskLoading, setNetdiskLoading] = useState(false);
  const [netdiskError, setNetdiskError] = useState<string | null>(null);
  const [netdiskTotal, setNetdiskTotal] = useState(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const handleNetDiskSearch = useCallback(async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const currentRequestId = ++requestIdRef.current;

    setNetdiskLoading(true);
    setNetdiskError(null);
    setNetdiskResults(null);
    setNetdiskTotal(0);

    try {
      const response = await fetch(
        `/api/netdisk/search?q=${encodeURIComponent(trimmed)}`,
        { signal: controller.signal },
      );
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      if (currentRequestId !== requestIdRef.current) return;

      if (data.success) {
        setNetdiskResults(data.data?.merged_by_type || {});
        setNetdiskTotal(data.data?.total || 0);
      } else {
        setNetdiskError(data.error || '网盘搜索失败');
      }
    } catch (error: unknown) {
      if (
        currentRequestId !== requestIdRef.current ||
        controller.signal.aborted
      ) {
        return;
      }
      console.error('网盘搜索请求失败:', error);
      setNetdiskError('网盘搜索请求失败，请稍后重试');
    } finally {
      if (currentRequestId === requestIdRef.current) {
        setNetdiskLoading(false);
      }
    }
  }, []);

  return {
    netdiskResults,
    netdiskLoading,
    netdiskError,
    netdiskTotal,
    handleNetDiskSearch,
  };
};
