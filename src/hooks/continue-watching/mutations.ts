import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { HOME_RENDER_LIMITS } from '@/lib/constants/home';
import type { PlayRecordsReconciliationResult } from '@/lib/db.client';
import { paginatePlayRecords } from '@/lib/play-records-pagination';
import { parseStorageKey } from '@/lib/storage-key';
import type { PlayRecord } from '@/lib/types';

import type { ContinueWatchingReaders } from './reads';
import {
  type ClearStatus,
  type ContinueWatchingControllerContext,
  type DeleteAction,
  reportActionError,
} from './types';

export interface ContinueWatchingMutations {
  deleteRecord: (key: string) => void;
  clearAll: () => void;
  retryPlayRecords: () => Promise<void>;
}

/**
 * 继续观看写与恢复链路控制器：
 * 封装乐观删除（shield + 失败补偿）、清空状态机、权威核实与重试调度。
 */
export function createContinueWatchingMutations(
  ctx: ContinueWatchingControllerContext,
  readers: ContinueWatchingReaders,
): ContinueWatchingMutations {
  const {
    state,
    getDbClient,
    setPage,
    setLoadingPlayRecords,
    setLoadingMorePlayRecords,
    applyLoadError,
    filterShieldedRecords,
    cancelSyncDebounce,
  } = ctx;

  const settleWithAuthoritativeSnapshot = (
    records: Record<string, PlayRecord>,
    options: { rebuild: boolean },
  ): string[] => {
    const restoredKeys: string[] = [];
    const trackedKeys = new Set<string>([
      ...Array.from(state.deleteActions.keys()),
      ...Array.from(state.pendingVerify),
    ]);
    for (const key of Array.from(trackedKeys)) {
      if (records[key]) {
        state.shield.delete(key);
        restoredKeys.push(key);
      }
    }
    state.deleteActions.clear();
    state.pendingVerify.clear();

    if (options.rebuild) {
      const desired = state.desiredKeys;
      const filtered = filterShieldedRecords(records);
      const paged = paginatePlayRecords(filtered, {
        pageSize: HOME_RENDER_LIMITS.CONTINUE_WATCHING_PAGE,
        includeKeys: desired,
      });
      setPage(() => ({
        records: paged.records,
        cursor: paged.nextCursor,
        baseIncludeKeys: desired,
        hasMore: paged.hasMore,
      }));
      setLoadingPlayRecords(false);
      setLoadingMorePlayRecords(false);
    } else {
      setPage((current) => {
        if (!current?.records) return current;
        const nextRecords = { ...current.records };
        let changed = false;
        for (const key of restoredKeys) {
          if (records[key] && !(key in nextRecords)) {
            nextRecords[key] = records[key];
            changed = true;
          }
        }
        return changed ? { ...current, records: nextRecords } : current;
      });
    }
    return restoredKeys;
  };

  const verifyAuthoritative = async (): Promise<void> => {
    const capturedGeneration = state.generation;
    try {
      const db = await getDbClient();
      const snapshot = await db.reconcilePlayRecordsAuthoritative();

      if (state.generation !== capturedGeneration) return;
      const currentUsername = getAuthInfoFromBrowserCookie()?.username || null;
      if (snapshot.username !== currentUsername) return;

      settleWithAuthoritativeSnapshot(snapshot.records, {
        rebuild: state.clearStatus === 'unknown',
      });
      if (state.clearStatus === 'unknown') {
        state.clearStatus = 'idle';
      }
      if (
        state.errorCause === 'delete-verify' ||
        state.errorCause === 'clear-verify'
      ) {
        applyLoadError(null);
      }
      readers.scheduleSync();
    } catch (error) {
      reportActionError('核实播放记录失败:', error);
    }
  };

  const retrySyncKeys = async (): Promise<void> => {
    const records = state.page?.records ?? {};
    const keys = Array.from(state.failedSyncKeys).filter(
      (key) =>
        state.desiredKeys.includes(key) &&
        !(key in records) &&
        !state.shield.has(key),
    );
    state.failedSyncKeys.clear();
    if (keys.length === 0) {
      if (state.errorCause === 'sync') applyLoadError(null);
      return;
    }
    await readers.runSync(keys);
  };

  const retryPlayRecords = (): Promise<void> => {
    if (state.retryPromise) return state.retryPromise;
    if (state.clearStatus === 'pending') return Promise.resolve();

    const promise = (async () => {
      if (state.clearStatus === 'unknown' || state.pendingVerify.size > 0) {
        await verifyAuthoritative();
        return;
      }
      if (state.errorCause === 'sync') {
        await retrySyncKeys();
        return;
      }
      if (state.errorCause === 'initial') {
        await readers.runInitialLoad('retry');
      }
    })().finally(() => {
      if (state.retryPromise === promise) {
        state.retryPromise = null;
      }
    });
    state.retryPromise = promise;
    promise.catch(() => undefined);
    return promise;
  };

  const deleteRecord = (key: string): void => {
    const parsedKey = parseStorageKey(key);
    if (!parsedKey) {
      reportActionError('删除播放记录失败: 无效的记录键', key);
      return;
    }

    if (state.deleteActions.has(key)) return;

    const token = ++state.actionToken;
    const capturedGeneration = state.generation;
    state.shield.add(key);
    const action: DeleteAction = { token, promise: Promise.resolve() };
    state.deleteActions.set(key, action);

    setPage((current) => {
      if (!current?.records?.[key]) return current;
      const nextRecords = { ...current.records };
      delete nextRecords[key];
      return { ...current, records: nextRecords };
    });

    const markPendingVerify = () => {
      state.pendingVerify.add(key);
      applyLoadError('delete-verify');
    };

    action.promise = (async () => {
      try {
        if (state.clearStatus === 'pending') {
          await state.clearPromise;
          const statusAfterSettle = state.clearStatus as ClearStatus;
          if (state.generation !== capturedGeneration) return;
          if (statusAfterSettle === 'unknown') {
            markPendingVerify();
            return;
          }
          if (statusAfterSettle === 'idle' && !state.page?.records?.[key]) {
            return;
          }
        }

        const db = await getDbClient();
        await db.deletePlayRecord(parsedKey.source, parsedKey.id);

        if (state.deleteActions.get(key)?.token === token) {
          state.deleteActions.delete(key);
        }
        state.pendingVerify.delete(key);
      } catch (error) {
        const actionStillCurrent =
          state.deleteActions.get(key)?.token === token;
        if (actionStillCurrent) {
          state.deleteActions.delete(key);
        }

        if (
          !actionStillCurrent ||
          state.generation !== capturedGeneration ||
          state.clearStatus !== 'idle'
        ) {
          return;
        }

        const reconciliation = (
          error as {
            reconciliation?: PlayRecordsReconciliationResult;
          }
        )?.reconciliation;

        if (reconciliation?.kind === 'cancelled') {
          return;
        }

        if (reconciliation?.kind === 'confirmed') {
          const db = await getDbClient();
          const storeRevision = db.getPlayRecordsRevision();
          if (storeRevision !== reconciliation.revision) {
            markPendingVerify();
            return;
          }

          const currentUsername =
            getAuthInfoFromBrowserCookie()?.username || null;
          if (reconciliation.username !== currentUsername) {
            return;
          }

          const authoritativeRecord = reconciliation.records[key];
          if (authoritativeRecord) {
            state.shield.delete(key);
            state.pendingVerify.delete(key);
            setPage((current) => {
              if (!current?.records) return current;
              if (current.records[key]) return current;
              return {
                ...current,
                records: { ...current.records, [key]: authoritativeRecord },
              };
            });
          }
          return;
        }

        markPendingVerify();
        reportActionError('删除播放记录失败:', error);
      }
    })();
  };

  const clearAll = (): void => {
    if (state.clearStatus === 'pending') return;
    state.clearStatus = 'pending';

    state.generation += 1;
    const capturedGeneration = state.generation;
    state.cancelInitialLoad?.();
    state.cancelInitialLoad = null;
    cancelSyncDebounce();
    state.activeRead = null;
    state.appendWanted = false;
    state.appendPromise = null;

    setPage(() => ({
      records: {},
      cursor: null,
      baseIncludeKeys: [],
      hasMore: false,
    }));
    setLoadingPlayRecords(false);
    setLoadingMorePlayRecords(false);
    applyLoadError(null);

    const promise = (async () => {
      try {
        const db = await getDbClient();
        await db.clearAllPlayRecords();

        if (state.generation !== capturedGeneration) return;
        state.clearStatus = 'idle';
        state.shield.clear();
        state.deleteActions.clear();
        state.pendingVerify.clear();
        state.failedSyncKeys.clear();
        state.confirmedMissing = new Set(state.desiredKeys);
      } catch (error) {
        if (state.generation !== capturedGeneration) return;
        const reconciliation = (
          error as { reconciliation?: PlayRecordsReconciliationResult }
        )?.reconciliation;

        if (reconciliation?.kind === 'confirmed') {
          const db = await getDbClient();
          const storeRevision = db.getPlayRecordsRevision();
          const currentUsername =
            getAuthInfoFromBrowserCookie()?.username || null;
          if (
            storeRevision === reconciliation.revision &&
            reconciliation.username === currentUsername
          ) {
            settleWithAuthoritativeSnapshot(reconciliation.records, {
              rebuild: true,
            });
            state.clearStatus = 'idle';
            return;
          }
          state.clearStatus = 'unknown';
          applyLoadError('clear-verify');
          return;
        }

        state.clearStatus = 'unknown';
        applyLoadError('clear-verify');
        reportActionError('清空播放记录失败:', error);
      }
    })();
    state.clearPromise = promise;
    promise.catch(() => undefined);
  };

  return {
    deleteRecord,
    clearAll,
    retryPlayRecords,
  };
}
