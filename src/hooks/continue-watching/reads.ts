import { HOME_RENDER_LIMITS } from '@/lib/constants/home';

import {
  type ContinueWatchingControllerContext,
  debugError,
  type ErrorCause,
  REFRESH_ERROR_CAUSES,
  SYNC_DEBOUNCE_MS,
} from './types';

export interface ContinueWatchingReaders {
  scheduleSync: () => void;
  runSync: (keys: string[]) => Promise<void>;
  runInitialLoad: (trigger: 'idle' | 'retry') => Promise<void>;
  runSilentRevalidate: () => Promise<void>;
  loadMorePlayRecords: () => Promise<void>;
}

/**
 * 继续观看读链路控制器：
 * 统一封装首拉、增量补拉、切回静默重验与分页 append，并保证同一会话至多一个有效在飞读。
 */
export function createContinueWatchingReaders(
  ctx: ContinueWatchingControllerContext,
): ContinueWatchingReaders {
  const {
    state,
    getDbClient,
    setPage,
    setLoadingPlayRecords,
    setLoadingMorePlayRecords,
    applyLoadError,
    filterShieldedRecords,
  } = ctx;

  const computeMissingKeys = (): string[] => {
    const records = state.page?.records ?? {};
    return state.desiredKeys.filter(
      (key) =>
        !(key in records) &&
        !state.shield.has(key) &&
        !state.confirmedMissing.has(key) &&
        !state.failedSyncKeys.has(key),
    );
  };

  const scheduleSync = (): void => {
    if (state.clearStatus !== 'idle') return;
    if (state.page === null) return;
    if (state.errorCause === 'initial') return;
    if (computeMissingKeys().length === 0) return;
    if (state.activeRead) return;
    if (state.syncDebounce) return;

    state.syncDebounce = setTimeout(() => {
      state.syncDebounce = null;
      if (state.clearStatus !== 'idle') return;
      if (state.page === null) return;
      if (state.errorCause === 'initial') return;
      if (state.activeRead) return;
      const missing = computeMissingKeys();
      if (missing.length === 0) return;
      void runSync(missing);
    }, SYNC_DEBOUNCE_MS);
  };

  const runSync = (keys: string[]): Promise<void> => {
    const capturedGeneration = state.generation;
    const seq = ++state.readSeq;
    const promise = (async () => {
      try {
        const db = await getDbClient();
        const pageResult = await db.getPlayRecordsPage({
          cursor: null,
          includeKeys: keys,
          pageSize: 1,
        });

        if (
          state.generation !== capturedGeneration ||
          seq !== state.readSeq ||
          state.activeRead?.seq !== seq ||
          state.clearStatus !== 'idle'
        ) {
          return;
        }

        const fetched = filterShieldedRecords(pageResult.records);
        const confirmedMissingKeys = keys.filter((key) => !(key in fetched));
        setPage((current) => {
          if (!current?.records) return current;
          const nextRecords = { ...current.records };
          let changed = false;
          for (const [key, record] of Object.entries(fetched)) {
            if (keys.includes(key) && !(key in nextRecords)) {
              nextRecords[key] = record;
              changed = true;
            }
          }
          return changed ? { ...current, records: nextRecords } : current;
        });
        for (const key of confirmedMissingKeys) {
          state.confirmedMissing.add(key);
        }
        for (const key of keys) {
          state.failedSyncKeys.delete(key);
        }
        if (state.errorCause === 'sync') {
          applyLoadError(null);
        }
      } catch (error) {
        debugError('继续观看补拉失败:', error);
        if (
          state.generation !== capturedGeneration ||
          seq !== state.readSeq ||
          state.clearStatus !== 'idle'
        ) {
          return;
        }
        for (const key of keys) {
          state.failedSyncKeys.add(key);
        }
        applyLoadError('sync');
      } finally {
        if (state.activeRead?.seq === seq) {
          state.activeRead = null;
        }
        scheduleSync();
      }
    })();
    state.activeRead = { kind: 'sync', seq, promise };
    return promise;
  };

  const runInitialLoad = (_trigger: 'idle' | 'retry'): Promise<void> => {
    if (state.clearStatus !== 'idle') return Promise.resolve();
    if (state.activeRead) return Promise.resolve();

    const capturedGeneration = state.generation;
    const seq = ++state.readSeq;
    const promise = (async () => {
      try {
        const db = await getDbClient();
        const includeKeys = state.desiredKeys;
        const pageResult = await db.getPlayRecordsPage({
          cursor: null,
          includeKeys,
          pageSize: HOME_RENDER_LIMITS.CONTINUE_WATCHING_PAGE,
        });

        if (
          state.generation !== capturedGeneration ||
          seq !== state.readSeq ||
          state.activeRead?.seq !== seq ||
          state.clearStatus !== 'idle'
        ) {
          return;
        }

        const records = filterShieldedRecords(pageResult.records);
        setPage(() => ({
          records,
          cursor: pageResult.nextCursor,
          baseIncludeKeys: includeKeys,
          hasMore: pageResult.hasMore,
        }));
        setLoadingPlayRecords(false);
        if (state.errorCause === 'initial') {
          applyLoadError(null);
        }
      } catch (error) {
        debugError('加载播放记录失败:', error);
        if (
          state.generation !== capturedGeneration ||
          seq !== state.readSeq ||
          state.clearStatus !== 'idle'
        ) {
          return;
        }
        setLoadingPlayRecords(false);
        applyLoadError('initial');
      } finally {
        if (state.activeRead?.seq === seq) {
          state.activeRead = null;
        }
        scheduleSync();
      }
    })();
    state.activeRead = { kind: 'initial', seq, promise };
    return promise;
  };

  const runSilentRevalidate = (): Promise<void> => {
    if (state.clearStatus !== 'idle') return Promise.resolve();
    if (state.activeRead) return Promise.resolve();
    if (state.deleteActions.size > 0 || state.pendingVerify.size > 0) {
      return Promise.resolve();
    }
    if (state.page === null) return Promise.resolve();

    const capturedGeneration = state.generation;
    const seq = ++state.readSeq;
    const promise = (async () => {
      try {
        const db = await getDbClient();
        const includeKeys = state.desiredKeys;
        const pageResult = await db.getPlayRecordsPage({
          cursor: null,
          includeKeys,
          pageSize: HOME_RENDER_LIMITS.CONTINUE_WATCHING_PAGE,
        });

        if (
          state.generation !== capturedGeneration ||
          seq !== state.readSeq ||
          state.activeRead?.seq !== seq ||
          state.clearStatus !== 'idle' ||
          state.deleteActions.size > 0
        ) {
          return;
        }

        const freshFirstPage = filterShieldedRecords(pageResult.records);
        setPage((current) => {
          if (
            !pageResult.hasMore ||
            !current ||
            Object.keys(current.records).length <=
              HOME_RENDER_LIMITS.CONTINUE_WATCHING_PAGE
          ) {
            return {
              records: freshFirstPage,
              cursor: pageResult.nextCursor,
              baseIncludeKeys: includeKeys,
              hasMore: pageResult.hasMore,
            };
          }
          return {
            ...current,
            records: filterShieldedRecords({
              ...current.records,
              ...freshFirstPage,
            }),
          };
        });
      } catch {
        // 静默重验失败不打扰已有视图
      } finally {
        if (state.activeRead?.seq === seq) {
          state.activeRead = null;
        }
        scheduleSync();
      }
    })();
    state.activeRead = { kind: 'revalidate', seq, promise };
    return promise;
  };

  const appendGuardFail = (): boolean => {
    if (state.clearStatus !== 'idle') return true;
    if (state.page === null) return true;
    if (!state.page.hasMore || !state.page.cursor) return true;
    if (
      state.errorCause === 'initial' ||
      REFRESH_ERROR_CAUSES.includes(
        state.errorCause as Exclude<ErrorCause, null>,
      )
    ) {
      return true;
    }
    return false;
  };

  const runAppend = (): Promise<void> => {
    const capturedGeneration = state.generation;
    const seq = ++state.readSeq;
    const self: { promise?: Promise<void> } = {};
    const promise = (async () => {
      try {
        setLoadingMorePlayRecords(true);
        const db = await getDbClient();
        const cursor = state.page?.cursor ?? null;
        const includeKeys = state.page?.baseIncludeKeys ?? [];
        const pageResult = await db.getPlayRecordsPage({
          cursor,
          includeKeys,
          pageSize: HOME_RENDER_LIMITS.CONTINUE_WATCHING_PAGE,
        });

        if (
          state.generation !== capturedGeneration ||
          seq !== state.readSeq ||
          state.activeRead?.seq !== seq ||
          state.clearStatus !== 'idle'
        ) {
          return;
        }

        const fetched = filterShieldedRecords(pageResult.records);
        setPage((current) => {
          if (!current?.records) return current;
          const nextRecords = { ...current.records };
          for (const [key, record] of Object.entries(fetched)) {
            if (!(key in nextRecords)) {
              nextRecords[key] = record;
            }
          }
          return {
            ...current,
            records: nextRecords,
            cursor: pageResult.nextCursor,
            hasMore: pageResult.hasMore,
          };
        });
        setLoadingMorePlayRecords(false);
        if (state.errorCause === 'append') {
          applyLoadError(null);
        }
      } catch (error) {
        debugError('加载更多播放记录失败:', error);
        if (
          state.generation !== capturedGeneration ||
          seq !== state.readSeq ||
          state.clearStatus !== 'idle'
        ) {
          return;
        }
        setLoadingMorePlayRecords(false);
        applyLoadError('append');
      } finally {
        if (self.promise && state.appendPromise === self.promise) {
          state.appendPromise = null;
        }
        if (state.activeRead?.seq === seq) {
          state.activeRead = null;
        }
        scheduleSync();
      }
    })();
    self.promise = promise;
    state.activeRead = { kind: 'append', seq, promise };
    state.appendPromise = promise;
    promise.catch(() => undefined);
    return promise;
  };

  const loadMorePlayRecords = (): Promise<void> => {
    if (state.appendPromise) return state.appendPromise;
    if (appendGuardFail()) return Promise.resolve();

    if (state.activeRead) {
      if (state.appendWanted) return Promise.resolve();
      state.appendWanted = true;
      const pending = state.activeRead.promise.then(() => {
        state.appendWanted = false;
        if (appendGuardFail()) return;
        return runAppend();
      });
      pending.catch(() => undefined);
      return pending;
    }

    return runAppend();
  };

  return {
    scheduleSync,
    runSync,
    runInitialLoad,
    runSilentRevalidate,
    loadMorePlayRecords,
  };
}
