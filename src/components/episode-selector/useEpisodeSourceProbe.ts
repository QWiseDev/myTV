'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { SearchResult } from '@/lib/types';
import { buildDefaultUserMenuSettings } from '@/lib/user-menu-settings';

import {
  buildEpisodeProbeCacheKey,
  buildEpisodeSourceKey,
  EpisodeSourceCheckResult,
  EpisodeSourceProbeError,
  isEpisodeProbeResultFresh,
  planEpisodeSourceChecks,
  probePlayableMediaUrl,
  runEpisodeSourceChecks,
} from '@/app/play/utils/episodeSourceCheck';

import type { EpisodeCheckRunState } from './SourceSwitchTab';

interface UseEpisodeSourceProbeOptions {
  activeTab: 'episodes' | 'sources';
  availableSources: SearchResult[];
  value: number;
  selectedEpisodeIndex: number;
  currentSource?: string;
  currentId?: string;
}

export function useEpisodeSourceProbe({
  activeTab,
  availableSources,
  value,
  selectedEpisodeIndex,
  currentSource,
  currentId,
}: UseEpisodeSourceProbeOptions) {
  // 自动测速与"检查当前集"共用一份结果（key: sourceKey::episode-N），
  // TTL 内互相复用，避免对同一地址重复探测下载
  const [probeResults, setProbeResults] = useState<
    Map<string, EpisodeSourceCheckResult>
  >(new Map());
  const probeResultsRef = useRef<Map<string, EpisodeSourceCheckResult>>(
    new Map(),
  );

  const upsertProbeResult = useCallback(
    (cacheKey: string, result: EpisodeSourceCheckResult) => {
      const next = new Map(probeResultsRef.current);
      next.set(cacheKey, result);
      probeResultsRef.current = next;
      setProbeResults(next);
    },
    [],
  );

  const [episodeCheckRun, setEpisodeCheckRun] = useState<EpisodeCheckRunState>({
    runId: 0,
    status: 'idle',
    episodeIndex: null,
    total: 0,
    completed: 0,
  });

  const episodeCheckAbortRef = useRef<AbortController | null>(null);
  const autoProbeAbortRef = useRef<AbortController | null>(null);
  const episodeCheckRunIdRef = useRef(0);
  const lastEpisodeIndexRef = useRef<number>(value - 1);

  // 自动探测单个源：与"检查当前集"同一套判定口径（跳过/失败带原因）
  const runAutoProbe = useCallback(
    async (source: SearchResult, signal: AbortSignal) => {
      const sourceKey = buildEpisodeSourceKey(source);
      const episodeIndex = selectedEpisodeIndex;
      const cacheKey = buildEpisodeProbeCacheKey(sourceKey, episodeIndex);

      const writeResult = (
        patch: Omit<
          EpisodeSourceCheckResult,
          'checkedAt' | 'sourceKey' | 'episodeIndex'
        >,
      ) => {
        if (signal.aborted) return;
        upsertProbeResult(cacheKey, {
          sourceKey,
          episodeIndex,
          ...patch,
          checkedAt: Date.now(),
        });
      };
      const skip = (message: string) =>
        writeResult({ status: 'skipped', message });

      const episodes = source.episodes || [];
      if (episodes.length === 0) return skip('无播放地址');
      if (episodeIndex >= episodes.length) return skip('无此集');
      const raw = (episodes[episodeIndex] || '').trim();
      if (!raw) return skip('播放地址为空');
      if (raw.startsWith('magnet:')) return skip('磁力链接不支持检测');

      try {
        const metrics = await probePlayableMediaUrl(raw, {
          timeoutMs: 10000,
          signal,
          adFilterType: source.source,
          sourceKey: source.source,
        });
        if (signal.aborted) return;
        writeResult({
          status: 'success',
          url: raw,
          quality: metrics.quality,
          loadSpeed: metrics.loadSpeed,
          pingTimeMs: metrics.pingTimeMs,
          slow: metrics.slow,
          message: metrics.slow ? '速度偏慢' : '可播放',
        });
      } catch (err) {
        // 被手动检查/切集中止时不写入，避免把"已取消"误标为检测失败
        if (signal.aborted) return;
        const isProbeError = err instanceof EpisodeSourceProbeError;
        writeResult({
          status: 'error',
          url: raw,
          message: isProbeError
            ? err.message
            : err instanceof Error
              ? err.message
              : '检测失败',
          details: isProbeError ? err.details : undefined,
        });
      }
    },
    [selectedEpisodeIndex, upsertProbeResult],
  );

  // 读取本地"优选和测速"开关，并响应用户菜单中的实时切换
  const [optimizationEnabled, setOptimizationEnabled] = useState<boolean>(
    () => {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('enableOptimization');
        if (saved !== null) {
          try {
            return Boolean(JSON.parse(saved));
          } catch {
            /* ignore */
          }
        }
      }
      return buildDefaultUserMenuSettings().enableOptimization;
    },
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncOptimization = () => {
      const saved = localStorage.getItem('enableOptimization');
      if (saved === null) {
        setOptimizationEnabled(
          buildDefaultUserMenuSettings().enableOptimization,
        );
        return;
      }
      try {
        setOptimizationEnabled(Boolean(JSON.parse(saved)));
      } catch {
        // ignore invalid storage payload
      }
    };
    window.addEventListener('storage', syncOptimization);
    window.addEventListener('localStorageChanged', syncOptimization);
    return () => {
      window.removeEventListener('storage', syncOptimization);
      window.removeEventListener('localStorageChanged', syncOptimization);
    };
  }, []);

  // 当切换到换源tab并且有源数据时，串行异步探测尚未有新鲜结果的源
  useEffect(() => {
    if (autoProbeAbortRef.current) {
      try {
        autoProbeAbortRef.current.abort();
      } catch {
        // ignore
      }
      autoProbeAbortRef.current = null;
    }

    if (
      !optimizationEnabled ||
      episodeCheckRun.status === 'running' ||
      episodeCheckRun.status === 'cancelling' ||
      activeTab !== 'sources' ||
      availableSources.length === 0
    ) {
      return;
    }

    const pendingSources = availableSources.filter((source) => {
      const sourceKey = buildEpisodeSourceKey(source);
      const cacheKey = buildEpisodeProbeCacheKey(
        sourceKey,
        selectedEpisodeIndex,
      );
      const episodes = source.episodes || [];
      const url = (episodes[selectedEpisodeIndex] || '').trim();
      return !isEpisodeProbeResultFresh(
        probeResultsRef.current.get(cacheKey),
        url,
      );
    });

    if (pendingSources.length === 0) return;

    const controller = new AbortController();
    autoProbeAbortRef.current = controller;

    const runAutoProbes = async () => {
      let cursor = 0;
      while (cursor < pendingSources.length && !controller.signal.aborted) {
        const source = pendingSources[cursor];
        cursor += 1;
        await runAutoProbe(source, controller.signal);
      }

      if (autoProbeAbortRef.current === controller) {
        autoProbeAbortRef.current = null;
      }
    };

    void runAutoProbes();

    return () => {
      try {
        controller.abort();
      } catch {
        // ignore
      }
      if (autoProbeAbortRef.current === controller) {
        autoProbeAbortRef.current = null;
      }
    };
  }, [
    activeTab,
    availableSources,
    episodeCheckRun.status,
    optimizationEnabled,
    runAutoProbe,
    selectedEpisodeIndex,
  ]);

  const isEpisodeChecking =
    episodeCheckRun.status === 'running' ||
    episodeCheckRun.status === 'cancelling';

  const cancelEpisodeCheck = useCallback(() => {
    if (!episodeCheckAbortRef.current) return;
    try {
      setEpisodeCheckRun((prev) =>
        prev.status === 'running' ? { ...prev, status: 'cancelling' } : prev,
      );
      episodeCheckAbortRef.current.abort();
    } catch {
      // ignore
    }
  }, []);

  // 切集时清理检查状态，避免结果误读
  useEffect(() => {
    const episodeIndex = value - 1;
    if (lastEpisodeIndexRef.current === episodeIndex) return;
    lastEpisodeIndexRef.current = episodeIndex;

    episodeCheckRunIdRef.current += 1;

    if (episodeCheckAbortRef.current) {
      try {
        episodeCheckAbortRef.current.abort();
      } catch {
        // ignore
      }
      episodeCheckAbortRef.current = null;
    }

    setEpisodeCheckRun({
      runId: episodeCheckRunIdRef.current,
      status: 'idle',
      episodeIndex,
      total: 0,
      completed: 0,
      currentSourceKey: undefined,
    });
  }, [value]);

  useEffect(() => {
    return () => {
      episodeCheckRunIdRef.current += 1;
      if (episodeCheckAbortRef.current) {
        try {
          episodeCheckAbortRef.current.abort();
        } catch {
          // ignore
        }
        episodeCheckAbortRef.current = null;
      }
      if (autoProbeAbortRef.current) {
        try {
          autoProbeAbortRef.current.abort();
        } catch {
          // ignore
        }
        autoProbeAbortRef.current = null;
      }
    };
  }, []);

  const startEpisodeCheck = useCallback(
    async (options?: { force?: boolean }) => {
      if (isEpisodeChecking) return;
      const force = options?.force ?? false;

      if (autoProbeAbortRef.current) {
        try {
          autoProbeAbortRef.current.abort();
        } catch {
          // ignore
        }
        autoProbeAbortRef.current = null;
      }

      episodeCheckRunIdRef.current += 1;
      const runId = episodeCheckRunIdRef.current;

      const episodeIndex = value - 1;
      const plan = planEpisodeSourceChecks({
        sources: availableSources,
        episodeIndex,
        currentSource,
        currentId,
      });

      setEpisodeCheckRun({
        runId,
        status: 'running',
        episodeIndex,
        total: plan.length,
        completed: 0,
        currentSourceKey: undefined,
      });

      const controller = new AbortController();
      episodeCheckAbortRef.current = controller;

      const isFinal = (s: EpisodeSourceCheckResult['status']) =>
        s === 'success' ||
        s === 'error' ||
        s === 'skipped' ||
        s === 'cancelled';

      const countedKeys = new Set<string>();

      const onUpdate = (next: EpisodeSourceCheckResult) => {
        if (episodeCheckRunIdRef.current !== runId) return;

        const cacheKey = buildEpisodeProbeCacheKey(
          next.sourceKey,
          next.episodeIndex,
        );
        upsertProbeResult(cacheKey, next);

        if (isFinal(next.status) && !countedKeys.has(cacheKey)) {
          countedKeys.add(cacheKey);
          setEpisodeCheckRun((run) =>
            run.runId !== runId
              ? run
              : {
                  ...run,
                  completed: Math.min(run.total, run.completed + 1),
                },
          );
        }

        if (next.status === 'checking') {
          setEpisodeCheckRun((run) =>
            run.runId !== runId
              ? run
              : {
                  ...run,
                  currentSourceKey: next.sourceKey,
                },
          );
        }
      };

      try {
        await runEpisodeSourceChecks({
          plan,
          signal: controller.signal,
          resolveUrl: async (item, signal) => {
            if (signal.aborted) {
              return { skippedReason: '已取消' };
            }
            const raw = (item.episodeData || '').trim();
            if (!raw) {
              return { skippedReason: '播放地址为空' };
            }
            if (raw.startsWith('magnet:')) {
              return { skippedReason: '磁力链接不支持检测' };
            }
            return { url: raw };
          },
          probeUrl: async (url, signal, item) =>
            probePlayableMediaUrl(url, {
              timeoutMs: 10000,
              signal,
              adFilterType: item.source.source,
              sourceKey: item.source.source,
            }),
          resolveCache: force
            ? undefined
            : (item) => {
                const cacheKey = buildEpisodeProbeCacheKey(
                  item.sourceKey,
                  item.episodeIndex,
                );
                const cached = probeResultsRef.current.get(cacheKey);
                if (!cached) return null;
                const url = (item.episodeData || '').trim();
                return isEpisodeProbeResultFresh(cached, url) ? cached : null;
              },
          concurrency: 3,
          onUpdate,
        });

        setEpisodeCheckRun((run) =>
          run.runId !== runId
            ? run
            : {
                ...run,
                status: controller.signal.aborted ? 'cancelled' : 'done',
                currentSourceKey: undefined,
              },
        );
      } catch {
        setEpisodeCheckRun((run) =>
          run.runId !== runId
            ? run
            : {
                ...run,
                status: controller.signal.aborted ? 'cancelled' : 'done',
                currentSourceKey: undefined,
              },
        );
      } finally {
        if (episodeCheckRunIdRef.current === runId) {
          episodeCheckAbortRef.current = null;
        }
      }
    },
    [
      availableSources,
      currentId,
      currentSource,
      isEpisodeChecking,
      upsertProbeResult,
      value,
    ],
  );

  return {
    probeResults,
    episodeCheckRun,
    isEpisodeChecking,
    startEpisodeCheck,
    cancelEpisodeCheck,
  };
}
