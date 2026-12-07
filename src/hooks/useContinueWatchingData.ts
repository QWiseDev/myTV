import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { scheduleIdleTask } from '@/lib/browser-scheduler';
import { HOME_RENDER_LIMITS } from '@/lib/constants/home';
import { paginatePlayRecords } from '@/lib/play-records-pagination';
import type { PlayRecord } from '@/lib/types';

import { createContinueWatchingMutations } from './continue-watching/mutations';
import { createContinueWatchingReaders } from './continue-watching/reads';
import {
  type ContinueWatchingControllerContext,
  createContinueWatchingRuntimeState,
  createInitialPageState,
  type ErrorCause,
  LOAD_ERROR_BY_CAUSE,
  normalizeKeys,
  type PageState,
  type PlayRecordsLoadError,
  type UseContinueWatchingDataOptions,
  VISIBILITY_REFRESH_MIN_HIDDEN_MS,
} from './continue-watching/types';

export type { PlayRecordsLoadError, UseContinueWatchingDataOptions };

/**
 * 继续观看分页数据与删除/清空动作：
 * - 支持 SSR initialPage 首屏零闪烁直出，跳过客户端初始瀑布；
 * - 读写与恢复策略按职责拆分在 continue-watching/{types,reads,mutations}.ts；
 * - 监听 playRecordsUpdated 与 visibilitychange，确保跨标签页/外部变更实时同步。
 */
export function useContinueWatchingData(
  ...args: [desiredKeys: string[], options?: UseContinueWatchingDataOptions]
) {
  const [desiredKeys, options] = args;
  const eager = options?.eager === true;
  const initialPage = options?.initialPage ?? null;

  const initialState = useMemo(
    () => createInitialPageState(initialPage, desiredKeys),
    // 仅挂载首帧消费 initialPage 建立基线
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [page, setPageState] = useState<PageState | null>(initialState);
  const [loadingPlayRecords, setLoadingPlayRecords] = useState(
    initialState === null,
  );
  const [loadingMorePlayRecords, setLoadingMorePlayRecords] = useState(false);
  const [playRecordsLoadError, setPlayRecordsLoadError] =
    useState<PlayRecordsLoadError>(null);

  const runtimeRef = useRef(
    createContinueWatchingRuntimeState(initialState, desiredKeys),
  );

  const desiredSignature = useMemo(
    () => normalizeKeys(desiredKeys).join('\0'),
    [desiredKeys],
  );

  const setPage = useCallback(
    (updater: (current: PageState | null) => PageState | null) => {
      setPageState((current) => {
        const next = updater(current);
        runtimeRef.current.page = next;
        return next;
      });
    },
    [],
  );

  const applyLoadError = useCallback((cause: ErrorCause) => {
    runtimeRef.current.errorCause = cause;
    setPlayRecordsLoadError(cause ? LOAD_ERROR_BY_CAUSE[cause] : null);
  }, []);

  const filterShieldedRecords = useCallback(
    (records: Record<string, PlayRecord>): Record<string, PlayRecord> => {
      if (runtimeRef.current.shield.size === 0) return records;
      return Object.fromEntries(
        Object.entries(records).filter(
          ([key]) => !runtimeRef.current.shield.has(key),
        ),
      );
    },
    [],
  );

  const cancelSyncDebounce = useCallback(() => {
    if (runtimeRef.current.syncDebounce) {
      clearTimeout(runtimeRef.current.syncDebounce);
      runtimeRef.current.syncDebounce = null;
    }
  }, []);

  const getDbClient = useCallback(() => {
    if (!runtimeRef.current.dbClientPromise) {
      runtimeRef.current.dbClientPromise = import('@/lib/db.client');
    }
    return runtimeRef.current.dbClientPromise;
  }, []);

  const controllerRef = useRef<{
    readers: ReturnType<typeof createContinueWatchingReaders>;
    mutations: ReturnType<typeof createContinueWatchingMutations>;
  } | null>(null);

  const getController = useCallback(() => {
    if (!controllerRef.current) {
      const ctx: ContinueWatchingControllerContext = {
        state: runtimeRef.current,
        getDbClient,
        setPage,
        setLoadingPlayRecords,
        setLoadingMorePlayRecords,
        applyLoadError,
        filterShieldedRecords,
        cancelSyncDebounce,
      };
      const readers = createContinueWatchingReaders(ctx);
      const mutations = createContinueWatchingMutations(ctx, readers);
      controllerRef.current = { readers, mutations };
    }
    return controllerRef.current;
  }, [
    applyLoadError,
    cancelSyncDebounce,
    filterShieldedRecords,
    getDbClient,
    setPage,
  ]);

  // desired keys 同步
  useEffect(() => {
    const state = runtimeRef.current;
    const normalized = normalizeKeys(desiredKeys);
    state.desiredKeys = normalized;
    const normalizedSet = new Set(normalized);
    state.confirmedMissing = new Set(
      Array.from(state.confirmedMissing).filter((key) =>
        normalizedSet.has(key),
      ),
    );
    getController().readers.scheduleSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desiredSignature, getController]);

  // 外部 playRecordsUpdated 事件 & 标签页可见性切回同步
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const state = runtimeRef.current;
    const controller = getController();

    const handlePlayRecordsUpdated = (event: Event) => {
      if (
        state.clearStatus !== 'idle' ||
        state.deleteActions.size > 0 ||
        state.pendingVerify.size > 0
      ) {
        return;
      }

      const detail = (event as CustomEvent<Record<string, PlayRecord>>).detail;
      if (!detail || typeof detail !== 'object') {
        return;
      }

      state.readSeq += 1;
      state.activeRead = null;
      state.appendPromise = null;
      setLoadingMorePlayRecords(false);
      const desired = state.desiredKeys;
      const currentLoadedCount = Object.keys(state.page?.records ?? {}).length;
      const pageSize = Math.max(
        HOME_RENDER_LIMITS.CONTINUE_WATCHING_PAGE,
        currentLoadedCount,
      );
      const filtered = filterShieldedRecords(detail);
      const paged = paginatePlayRecords(filtered, {
        pageSize,
        includeKeys: desired,
      });

      setPage(() => ({
        records: paged.records,
        cursor: paged.nextCursor,
        baseIncludeKeys: desired,
        hasMore: paged.hasMore,
      }));
      setLoadingPlayRecords(false);
      if (state.errorCause === 'initial') {
        applyLoadError(null);
      }
      controller.readers.scheduleSync();
    };

    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.hidden) {
        state.hiddenSince = Date.now();
        return;
      }
      const hiddenSince = state.hiddenSince;
      state.hiddenSince = null;
      if (
        hiddenSince !== null &&
        Date.now() - hiddenSince >= VISIBILITY_REFRESH_MIN_HIDDEN_MS
      ) {
        void controller.readers.runSilentRevalidate();
      }
    };

    window.addEventListener('playRecordsUpdated', handlePlayRecordsUpdated);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      window.removeEventListener(
        'playRecordsUpdated',
        handlePlayRecordsUpdated,
      );
      if (typeof document !== 'undefined') {
        document.removeEventListener(
          'visibilitychange',
          handleVisibilityChange,
        );
      }
    };
  }, [applyLoadError, filterShieldedRecords, getController, setPage]);

  // 首拉调度（SSR 已提供 initialPage 时跳过首拉网络请求）
  useEffect(() => {
    const state = runtimeRef.current;
    const controller = getController();
    let cancelLoad: (() => void) | null = null;
    if (initialState !== null) {
      controller.readers.scheduleSync();
    } else if (eager) {
      void controller.readers.runInitialLoad('idle');
    } else {
      cancelLoad = scheduleIdleTask(
        () => {
          state.cancelInitialLoad = null;
          void controller.readers.runInitialLoad('idle');
        },
        {
          delayMs: 200,
          timeoutMs: 1000,
        },
      );
      state.cancelInitialLoad = cancelLoad;
    }

    return () => {
      cancelLoad?.();
      state.generation += 1;
      cancelSyncDebounce();
      state.activeRead = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadMorePlayRecords = useCallback(
    () => getController().readers.loadMorePlayRecords(),
    [getController],
  );
  const retryPlayRecords = useCallback(
    () => getController().mutations.retryPlayRecords(),
    [getController],
  );
  const deleteRecord = useCallback(
    (key: string) => getController().mutations.deleteRecord(key),
    [getController],
  );
  const clearAll = useCallback(
    () => getController().mutations.clearAll(),
    [getController],
  );

  const playRecords = page?.records ?? null;

  return {
    hasMorePlayRecords: page?.hasMore ?? false,
    loadingPlayRecords,
    loadingMorePlayRecords,
    loadMorePlayRecords,
    playRecords,
    playRecordsLoadError,
    retryPlayRecords,
    deleteRecord,
    clearAll,
  };
}
