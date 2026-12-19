'use client';

import { dispatchPlayRecordsUpdated } from './events';
import {
  applyOptimisticPlayRecordsMutation,
  commitAuthoritativePlayRecords,
  commitExternalPlayRecordsRead,
  commitOptimisticPlayRecordsClear,
  enqueuePlayRecordsMutation,
  getCurrentPlayRecordsUsername,
  getOrCreatePlayRecordsRead,
  getPlayRecordsPendingMutations,
  getPlayRecordsQueueTail,
  getPlayRecordsStoreRevision,
  getValidPlayRecordsSnapshot,
  invalidatePlayRecordsSnapshot,
  isPlayRecordsSnapshotSoftFresh,
  type MutationReconciliation,
  PlayRecordsMutationError,
  restorePlayRecordsSnapshot,
} from './store';
import { cacheManager } from '../cache-manager';
import {
  fetchFromApi,
  fetchWithAuth,
  invalidateWatchingUpdatesClientCache,
  triggerGlobalError,
} from '../core';
import {
  clearGuestPlayRecords,
  deleteGuestPlayRecord,
  ensureGuestPlayRecordsStorageSync,
  readGuestPlayRecords,
  saveGuestPlayRecord,
} from '../../guest-play-records';
import { findCrossKeySameShowRecords } from '../../play-record-merge';
import { resolvePlayRecordOriginalEpisodes } from '../../play-record-original-episodes';
import {
  DEFAULT_PLAY_RECORDS_PAGE_SIZE,
  paginatePlayRecords,
} from '../../play-records-pagination';
import { generateStorageKey } from '../../storage-key';
import type {
  PlayRecord,
  PlayRecordsPage,
  PlayRecordsPageOptions,
} from '../../types';
import { shouldInvalidateWatchingUpdates } from '../../watching-updates-invalidation';

function preparePlayRecordForSave(
  existingRecord: PlayRecord | undefined,
  record: PlayRecord,
): boolean {
  record.original_episodes = resolvePlayRecordOriginalEpisodes(
    existingRecord,
    record,
  );

  return shouldInvalidateWatchingUpdates(existingRecord || null, record);
}

/**
 * 内部单 key 权威预读：供冷态 savePlayRecord 校验原始集数/追更状态使用，
 * 避免一次写入触发全量 GET /api/playrecords；同时兼容旧式返回 map 的 mock。
 */
async function fetchAuthoritativePlayRecordByKey(
  key: string,
): Promise<PlayRecord | undefined> {
  const data = await fetchFromApi<
    { record?: PlayRecord | null } | Record<string, PlayRecord>
  >(`/api/playrecords?key=${encodeURIComponent(key)}`);

  if (data && typeof data === 'object' && 'record' in data) {
    return (data.record as PlayRecord | null | undefined) ?? undefined;
  }
  if (data && typeof data === 'object') {
    return (data as Record<string, PlayRecord>)[key];
  }
  return undefined;
}

// ---- 内部权威读取 ----

/**
 * 内部权威读取：直接、可抛错（禁止把 public API 降级返回的 {} 当作服务器确认空数据）。
 */
async function fetchAuthoritativePlayRecords(): Promise<
  Record<string, PlayRecord>
> {
  return fetchFromApi<Record<string, PlayRecord>>(`/api/playrecords`);
}

/**
 * 写队列任务内的权威补偿读取：具有队列独占执行权，提交不受 pending 门禁限制。
 * 身份变化时使旧用户快照失效并返回 null（不抛错，保持 ignored 补偿的 resolve 语义）。
 */
async function reconcilePlayRecordsWithinTask(
  username: string | null,
): Promise<Record<string, PlayRecord> | null> {
  if (getCurrentPlayRecordsUsername() !== username) {
    invalidatePlayRecordsSnapshot(username);
    return null;
  }

  let data: Record<string, PlayRecord>;
  try {
    data = await fetchAuthoritativePlayRecords();
  } catch (error) {
    // 补偿读取失败必须使缓存失效，不能继续把乐观快照当有效结果
    invalidatePlayRecordsSnapshot(username);
    throw error;
  }
  const result = commitAuthoritativePlayRecords(username, data);
  if (result === 'committed') {
    dispatchPlayRecordsUpdated(data, username);
  }
  return data;
}

/**
 * 写失败后的队列内补偿：执行一次完整权威读取供 hook 消费（不变量见方案 4.5）。
 * 补偿读取失败必须使缓存失效，且不把原写失败静默改成成功。
 */
async function compensatePlayRecords(
  username: string | null,
): Promise<MutationReconciliation> {
  if (getCurrentPlayRecordsUsername() !== username) {
    invalidatePlayRecordsSnapshot(username);
    return { kind: 'cancelled' };
  }

  try {
    const records = await reconcilePlayRecordsWithinTask(username);
    if (!records) {
      return { kind: 'cancelled' };
    }
    return { kind: 'confirmed', username, revision: 0, records };
  } catch {
    invalidatePlayRecordsSnapshot(username);
    return { kind: 'unconfirmed' };
  }
}

function assertSameUser(
  username: string | null,
  action: '保存' | '删除' | '清空',
): void {
  if (getCurrentPlayRecordsUsername() !== username) {
    invalidatePlayRecordsSnapshot(username);
    throw new PlayRecordsMutationError(`用户已切换，取消${action}播放记录`, {
      kind: 'cancelled',
    });
  }
}

function toMutationErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 后台同步播放记录快照：去重提交，与提交时快照比较，数据不同才派发事件。
 */
function scheduleBackgroundPlayRecordsSync(username: string | null): void {
  getOrCreatePlayRecordsRead(username, () =>
    fetchFromApi<Record<string, PlayRecord>>(`/api/playrecords`),
  )
    .then(({ data, revision }) => {
      const result = commitExternalPlayRecordsRead(username, revision, data);
      if (result === 'committed') {
        dispatchPlayRecordsUpdated(data, username);
      }
    })
    .catch((err) => {
      console.warn('后台同步播放记录失败:', err);
      triggerGlobalError('后台同步播放记录失败');
    });
}

// ---- API ----
/**
 * 读取全部播放记录。
 * 使用完整快照策略：优先返回有效快照，无 pending 写时后台异步同步最新数据。
 * 在服务端渲染阶段 (window === undefined) 时返回空对象，避免报错。
 */
export async function getAllPlayRecords(options?: {
  forceRevalidate?: boolean;
}): Promise<Record<string, PlayRecord>> {
  // 服务器端渲染阶段直接返回空，交由客户端 useEffect 再行请求
  if (typeof window === 'undefined') {
    return {};
  }

  // 访客（未登录）读取浏览器本地缓存，避免 401 触发跳登录
  if (!getCurrentPlayRecordsUsername()) {
    ensureGuestPlayRecordsStorageSync();
    return readGuestPlayRecords();
  }

  const username = getCurrentPlayRecordsUsername();
  const validSnapshot = getValidPlayRecordsSnapshot(username);

  if (validSnapshot) {
    // 软新鲜期内（30s）直接返回完整快照，不重复发后台全量 GET；
    // 超过软新鲜期且无 pending 写时再后台静默同步（支持 forceRevalidate 显式触发）。
    if (
      getPlayRecordsPendingMutations(username) === 0 &&
      (options?.forceRevalidate || !isPlayRecordsSnapshotSoftFresh(username))
    ) {
      scheduleBackgroundPlayRecordsSync(username);
    }
    return validSnapshot.data;
  }

  // cold 且存在 pending 写：等待已排队写完成后重新判断，避免读取越过写队列
  if (getPlayRecordsPendingMutations(username) > 0) {
    await getPlayRecordsQueueTail(username);
    const settledSnapshot = getValidPlayRecordsSnapshot(username);
    if (settledSnapshot) {
      if (
        getPlayRecordsPendingMutations(username) === 0 &&
        (options?.forceRevalidate || !isPlayRecordsSnapshotSoftFresh(username))
      ) {
        scheduleBackgroundPlayRecordsSync(username);
      }
      return settledSnapshot.data;
    }
  }

  // 缓存为空，使用去重机制从 API 获取并缓存
  try {
    const { data, revision } = await getOrCreatePlayRecordsRead(username, () =>
      fetchFromApi<Record<string, PlayRecord>>(`/api/playrecords`),
    );
    const result = commitExternalPlayRecordsRead(username, revision, data);
    if (result === 'stale') {
      return getValidPlayRecordsSnapshot(username)?.data ?? {};
    }
    return data;
  } catch (err) {
    console.error('获取播放记录失败:', err);
    triggerGlobalError('获取播放记录失败');
    return {};
  }
}

/**
 * 读取单条播放记录（O(1) 轻量路径）：
 * - 优先命中完整快照（0 网络）；
 * - 若快照冷态且无在飞读取，走 GET /api/playrecords?key=... 并发去重（不污染完整快照）。
 */
export async function getPlayRecordByKey(
  source: string,
  id: string,
): Promise<PlayRecord | null> {
  if (typeof window === 'undefined') {
    return null;
  }

  const key = generateStorageKey(source, id);

  if (!getCurrentPlayRecordsUsername()) {
    ensureGuestPlayRecordsStorageSync();
    return readGuestPlayRecords()[key] ?? null;
  }

  const username = getCurrentPlayRecordsUsername();
  const validSnapshot = getValidPlayRecordsSnapshot(username);
  if (validSnapshot) {
    return validSnapshot.data[key] ?? null;
  }

  if (getPlayRecordsPendingMutations(username) > 0) {
    await getPlayRecordsQueueTail(username);
    const settledSnapshot = getValidPlayRecordsSnapshot(username);
    if (settledSnapshot) {
      return settledSnapshot.data[key] ?? null;
    }
  }

  try {
    const record = await cacheManager.getOrCreateRequest(
      `playRecord:${username}:${key}`,
      () => fetchAuthoritativePlayRecordByKey(key),
    );
    return record ?? null;
  } catch (err) {
    console.warn('获取单条播放记录失败:', err);
    return null;
  }
}

export async function getPlayRecordsPage(
  options: PlayRecordsPageOptions = {},
): Promise<PlayRecordsPage> {
  if (typeof window === 'undefined') {
    return paginatePlayRecords({}, options);
  }

  // 访客（未登录）读取浏览器本地缓存并走同一分页函数，避免 401 触发跳登录
  if (!getCurrentPlayRecordsUsername()) {
    ensureGuestPlayRecordsStorageSync();
    return paginatePlayRecords(readGuestPlayRecords(), options);
  }

  try {
    const params = new URLSearchParams();
    if (options.cursor) {
      params.set('cursor', options.cursor);
    }
    options.includeKeys?.forEach((key) => {
      params.append('includeKey', key);
    });
    params.set(
      'pageSize',
      String(options.pageSize || DEFAULT_PLAY_RECORDS_PAGE_SIZE),
    );

    return await fetchFromApi<PlayRecordsPage>(
      `/api/playrecords?${params.toString()}`,
    );
  } catch (err) {
    console.warn('分页获取播放记录失败:', err);
    triggerGlobalError('分页获取播放记录失败');
    throw err;
  }
}

/**
 * 保存播放记录。
 * 使用乐观更新策略：先更新完整快照（立即生效），再异步同步到数据库。
 * @param existingRecords 可选参数：已有的播放记录，用于避免重复GET请求（部分数据不会写入缓存）
 */
export async function savePlayRecord(
  source: string,
  id: string,
  record: PlayRecord,
  existingRecords?: Record<string, PlayRecord>,
): Promise<void> {
  // 访客（未登录）保存到浏览器本地缓存并派发更新事件
  if (typeof window !== 'undefined' && !getCurrentPlayRecordsUsername()) {
    ensureGuestPlayRecordsStorageSync();
    const nextRecords = saveGuestPlayRecord(source, id, record);
    dispatchPlayRecordsUpdated(nextRecords, null);
    return;
  }

  const key = generateStorageKey(source, id);
  const username = getCurrentPlayRecordsUsername();

  // 乐观更新策略
  return enqueuePlayRecordsMutation(username, async () => {
    assertSameUser(username, '保存');

    try {
      const cachedRecords = getValidPlayRecordsSnapshot(username);
      let existingRecord: PlayRecord | undefined;
      if (cachedRecords) {
        existingRecord = cachedRecords.data[key];
      } else if (existingRecords) {
        existingRecord = existingRecords[key];
      } else if (record.origin !== 'live') {
        // 直播没有追更集数，累计时长已由频道会话读取，服务端仍会校验已有记录。
        // 内部单 key 预读：直接、可抛错的权威读取，避免冷态写触发全量 GET；
        // 预读失败同样视为本次保存失败并走统一补偿（禁止把失败读取降级为“记录不存在”）
        existingRecord = await fetchAuthoritativePlayRecordByKey(key);
      }

      assertSameUser(username, '保存');

      const invalidatesWatchingUpdates = preparePlayRecordForSave(
        existingRecord,
        record,
      );

      // 服务端不接收客户端 save_time；乐观快照仅本地展示排序用，
      // 临时补齐本地时间戳，权威值以后续 GET 的服务端打点为准
      const optimisticRecord: PlayRecord = {
        ...record,
        save_time: record.save_time ?? Date.now(),
      };

      const applied = applyOptimisticPlayRecordsMutation(
        username,
        (records) => {
          records[key] = optimisticRecord;
          // 镜像服务端跨源同名合并：乐观快照里同步移除旧源记录，避免界面残留
          for (const target of findCrossKeySameShowRecords(
            optimisticRecord,
            key,
            records,
          )) {
            delete records[target.key];
          }
        },
      );
      if (applied) {
        dispatchPlayRecordsUpdated(applied.next.data, username);
      }

      const response = await fetchWithAuth('/api/playrecords', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ key, record }),
      });
      const result = (await response.json()) as { ignored?: boolean };

      if (result.ignored) {
        if (applied) {
          restorePlayRecordsSnapshot(username, applied.previous);
          dispatchPlayRecordsUpdated(applied.previous.data, username);
        }
        try {
          await reconcilePlayRecordsWithinTask(username);
        } catch (reconcileError) {
          console.error('刷新被忽略保存后的播放记录失败:', reconcileError);
          triggerGlobalError('刷新播放记录缓存失败');
        }
      }

      if (
        (invalidatesWatchingUpdates || result.ignored) &&
        getCurrentPlayRecordsUsername() === username
      ) {
        await invalidateWatchingUpdatesClientCache();
      }
    } catch (err) {
      const reconciliation = await compensatePlayRecords(username);
      triggerGlobalError('保存播放记录失败');
      throw new PlayRecordsMutationError(
        toMutationErrorMessage(err),
        reconciliation,
        err,
      );
    }
  });
}

/**
 * 删除播放记录。
 * 使用乐观更新策略：先更新完整快照，再异步同步到数据库；
 * 失败时在队列内执行一次权威补偿读取（结果附着在 PlayRecordsMutationError 上），并仍然 reject。
 */
export async function deletePlayRecord(
  source: string,
  id: string,
): Promise<void> {
  // 访客（未登录）从浏览器本地缓存删除并派发更新事件
  if (typeof window !== 'undefined' && !getCurrentPlayRecordsUsername()) {
    ensureGuestPlayRecordsStorageSync();
    const nextRecords = deleteGuestPlayRecord(source, id);
    dispatchPlayRecordsUpdated(nextRecords, null);
    return;
  }

  const key = generateStorageKey(source, id);
  const username = getCurrentPlayRecordsUsername();

  // 乐观更新策略
  return enqueuePlayRecordsMutation(username, async () => {
    assertSameUser(username, '删除');

    const applied = applyOptimisticPlayRecordsMutation(username, (records) => {
      delete records[key];
    });
    if (applied) {
      dispatchPlayRecordsUpdated(applied.next.data, username);
    }

    try {
      await fetchWithAuth(`/api/playrecords?key=${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      if (getCurrentPlayRecordsUsername() === username) {
        await invalidateWatchingUpdatesClientCache();
      }
    } catch (err) {
      const reconciliation = await compensatePlayRecords(username);
      triggerGlobalError('删除播放记录失败');
      throw new PlayRecordsMutationError(
        toMutationErrorMessage(err),
        reconciliation,
        err,
      );
    }
  });
}

/**
 * 批量删除播放记录（单次 HTTP DELETE + 单次缓存乐观更新）。
 */
export async function deletePlayRecordsBatch(keys: string[]): Promise<void> {
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  if (uniqueKeys.length === 0) return;

  if (typeof window !== 'undefined' && !getCurrentPlayRecordsUsername()) {
    ensureGuestPlayRecordsStorageSync();
    let latestRecords = readGuestPlayRecords();
    for (const key of uniqueKeys) {
      const idx = key.indexOf('+');
      if (idx > 0) {
        latestRecords = deleteGuestPlayRecord(
          key.slice(0, idx),
          key.slice(idx + 1),
        );
      }
    }
    dispatchPlayRecordsUpdated(latestRecords, null);
    return;
  }

  const username = getCurrentPlayRecordsUsername();

  return enqueuePlayRecordsMutation(username, async () => {
    assertSameUser(username, '删除');

    const applied = applyOptimisticPlayRecordsMutation(username, (records) => {
      for (const key of uniqueKeys) {
        delete records[key];
      }
    });
    if (applied) {
      dispatchPlayRecordsUpdated(applied.next.data, username);
    }

    try {
      await fetchWithAuth('/api/playrecords', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keys: uniqueKeys }),
      });
      if (getCurrentPlayRecordsUsername() === username) {
        await invalidateWatchingUpdatesClientCache();
      }
    } catch (err) {
      const reconciliation = await compensatePlayRecords(username);
      triggerGlobalError('删除播放记录失败');
      throw new PlayRecordsMutationError(
        toMutationErrorMessage(err),
        reconciliation,
        err,
      );
    }
  });
}

/**
 * 清空全部播放记录
 * 使用乐观更新策略：先更新完整快照，再异步同步到数据库；
 * 失败时在队列内执行一次权威补偿读取（结果附着在 PlayRecordsMutationError 上），并仍然 reject。
 */
export async function clearAllPlayRecords(): Promise<void> {
  // 访客（未登录）清空浏览器本地缓存并派发更新事件
  if (typeof window !== 'undefined' && !getCurrentPlayRecordsUsername()) {
    ensureGuestPlayRecordsStorageSync();
    clearGuestPlayRecords();
    dispatchPlayRecordsUpdated({}, null);
    return;
  }

  const username = getCurrentPlayRecordsUsername();

  // 乐观更新策略
  return enqueuePlayRecordsMutation(username, async () => {
    assertSameUser(username, '清空');

    commitOptimisticPlayRecordsClear(username);
    dispatchPlayRecordsUpdated({}, username);

    try {
      await fetchWithAuth(`/api/playrecords`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });
      if (getCurrentPlayRecordsUsername() === username) {
        await invalidateWatchingUpdatesClientCache();
      }
    } catch (err) {
      const reconciliation = await compensatePlayRecords(username);
      triggerGlobalError('清空播放记录失败');
      throw new PlayRecordsMutationError(
        toMutationErrorMessage(err),
        reconciliation,
        err,
      );
    }
  });
}

// ---- 供新 hook / 维护入口使用的内部入口（不作为产品公共 API）----

export type PlayRecordsAuthoritativeSnapshot = {
  username: string | null;
  revision: number;
  records: Record<string, PlayRecord>;
};

/**
 * 手工 retry 使用的权威读取：排到写队列之后执行，不重复发送写请求。
 * 抛错（含用户切换取消）由调用方消费。
 */
export async function reconcilePlayRecordsAuthoritative(): Promise<PlayRecordsAuthoritativeSnapshot> {
  // 访客（未登录）直接返回本地缓存快照
  if (typeof window !== 'undefined' && !getCurrentPlayRecordsUsername()) {
    ensureGuestPlayRecordsStorageSync();
    return { username: null, revision: 0, records: readGuestPlayRecords() };
  }

  const username = getCurrentPlayRecordsUsername();
  return enqueuePlayRecordsMutation(username, async () => {
    if (getCurrentPlayRecordsUsername() !== username) {
      invalidatePlayRecordsSnapshot(username);
      throw new PlayRecordsMutationError('用户已切换，取消播放记录核实', {
        kind: 'cancelled',
      });
    }

    const records = await fetchAuthoritativePlayRecords();
    const result = commitAuthoritativePlayRecords(username, records);
    if (result === 'committed') {
      dispatchPlayRecordsUpdated(records, username);
    }
    return {
      username,
      revision: getPlayRecordsStoreRevision(username),
      records,
    };
  });
}

export { getPlayRecordsStoreRevision };
export { PlayRecordsMutationError };
export type { MutationReconciliation as PlayRecordsReconciliationResult };

/** 当前用户的 store revision（供 hook 做 receipt 时效校验） */
export function getPlayRecordsRevision(): number {
  return getPlayRecordsStoreRevision(getCurrentPlayRecordsUsername());
}

/**
 * 兼容入口：供 core.handleDatabaseOperationFailure('playRecords') 委托统一补偿。
 * 语义与旧 reconcilePlayRecordsCache 一致：成功返回 true，身份变化返回 false，读取失败抛错。
 */
export async function reconcilePlayRecordsForExternalCaller(
  username: string | null,
): Promise<boolean> {
  // 访客（未登录）无播放记录可补偿
  if (typeof window !== 'undefined' && !getCurrentPlayRecordsUsername()) {
    return false;
  }

  if (getCurrentPlayRecordsUsername() !== username) {
    invalidatePlayRecordsSnapshot(username);
    return false;
  }

  try {
    const records = await reconcilePlayRecordsWithinTask(username);
    return records !== null;
  } catch (error) {
    invalidatePlayRecordsSnapshot(username);
    throw error;
  }
}

/**
 * 将服务端返回的权威播放记录快照同步写入客户端缓存并通知订阅者
 *（供登录后合并本地缓存成功回调使用）。
 */
export async function syncAuthoritativePlayRecords(
  records: Record<string, PlayRecord>,
): Promise<void> {
  if (typeof window === 'undefined') return;
  const username = getCurrentPlayRecordsUsername();
  if (!username) return;

  const result = commitAuthoritativePlayRecords(username, records);
  if (result === 'committed') {
    dispatchPlayRecordsUpdated(records, username);
  }
  await invalidateWatchingUpdatesClientCache();
}

/** 供维护入口（forceRefresh / clearUserCache / 失效补偿）使用 */
export { invalidatePlayRecordsSnapshot as invalidatePlayRecordsStore };
