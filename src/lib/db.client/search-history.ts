/* eslint-disable no-console, @typescript-eslint/no-explicit-any, @typescript-eslint/no-empty-function */
'use client';

import { cacheManager } from './cache-manager';
import {
  fetchFromApi,
  fetchWithAuth,
  handleDatabaseOperationFailure,
  triggerGlobalError,
} from './core';
import { readThroughCache } from './read-through-cache';
import { getAuthInfoFromBrowserCookie } from '../auth';
import {
  addGuestSearchHistory,
  clearGuestSearchHistory,
  deleteGuestSearchHistory,
  ensureGuestSearchHistoryStorageSync,
  readGuestSearchHistory,
} from '../guest-search-history';

// ---------------- 搜索历史相关常量 ----------------
// 搜索历史最大保存条数
const SEARCH_HISTORY_LIMIT = 20;

function isGuest(): boolean {
  return (
    typeof window !== 'undefined' && !getAuthInfoFromBrowserCookie()?.username
  );
}

function dispatchSearchHistoryUpdated(history: string[]): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('searchHistoryUpdated', {
      detail: history,
    }),
  );
}

/* ---------------- 搜索历史相关 API ---------------- */

/**
 * 获取搜索历史。
 * 使用混合缓存策略：优先返回缓存数据，后台异步同步最新数据。
 */
export async function getSearchHistory(): Promise<string[]> {
  // 服务器端渲染阶段直接返回空
  if (typeof window === 'undefined') {
    return [];
  }

  // 访客（未登录）读取浏览器本地缓存，绝不触发 /api/searchhistory 401
  if (isGuest()) {
    ensureGuestSearchHistoryStorageSync();
    return readGuestSearchHistory();
  }

  try {
    return await readThroughCache<string[]>({
      readCache: () => cacheManager.getCachedSearchHistory(),
      writeCache: (data) => cacheManager.cacheSearchHistory(data),
      fetchFromServer: () => fetchFromApi<string[]>(`/api/searchhistory`),
      backgroundSyncKey: 'searchhistory-background-sync',
      initialFetchKey: 'searchhistory-initial-fetch',
      dispatchUpdated: (data) =>
        window.dispatchEvent(
          new CustomEvent('searchHistoryUpdated', {
            detail: data,
          }),
        ),
      warnSyncFailure: (err) => {
        console.warn('后台同步搜索历史失败:', err);
        triggerGlobalError('后台同步搜索历史失败');
      },
      handleFetchFailure: (err) => {
        console.error('获取搜索历史失败:', err);
        triggerGlobalError('获取搜索历史失败');
      },
    });
  } catch {
    return [];
  }
}

/**
 * 将关键字添加到搜索历史。
 * 使用乐观更新：先更新缓存，再异步同步到数据库。
 */
export async function addSearchHistory(keyword: string): Promise<void> {
  const trimmed = keyword.trim();
  if (!trimmed) return;

  // 访客（未登录）保存到浏览器本地缓存，避免 401 弹出登录框
  if (isGuest()) {
    ensureGuestSearchHistoryStorageSync();
    const nextHistory = addGuestSearchHistory(trimmed);
    dispatchSearchHistoryUpdated(nextHistory);
    return;
  }

  // 立即更新缓存
  const cachedHistory = cacheManager.getCachedSearchHistory() || [];
  const newHistory = [trimmed, ...cachedHistory.filter((k) => k !== trimmed)];
  // 限制长度
  if (newHistory.length > SEARCH_HISTORY_LIMIT) {
    newHistory.length = SEARCH_HISTORY_LIMIT;
  }
  cacheManager.cacheSearchHistory(newHistory);

  // 触发立即更新事件
  window.dispatchEvent(
    new CustomEvent('searchHistoryUpdated', {
      detail: newHistory,
    }),
  );

  // 异步同步到数据库
  try {
    await fetchWithAuth('/api/searchhistory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ keyword: trimmed }),
    });
  } catch (err) {
    await handleDatabaseOperationFailure('searchHistory', err);
  }
}

/**
 * 清空搜索历史。
 * 使用乐观更新：先更新缓存，再异步同步到数据库。
 */
export async function clearSearchHistory(): Promise<void> {
  // 访客（未登录）清空浏览器本地缓存
  if (isGuest()) {
    ensureGuestSearchHistoryStorageSync();
    clearGuestSearchHistory();
    dispatchSearchHistoryUpdated([]);
    return;
  }

  // 立即更新缓存
  cacheManager.cacheSearchHistory([]);

  // 触发立即更新事件
  window.dispatchEvent(
    new CustomEvent('searchHistoryUpdated', {
      detail: [],
    }),
  );

  // 异步同步到数据库
  try {
    await fetchWithAuth(`/api/searchhistory`, {
      method: 'DELETE',
    });
  } catch (err) {
    await handleDatabaseOperationFailure('searchHistory', err);
  }
}

/**
 * 删除单条搜索历史。
 * 使用乐观更新：先更新缓存，再异步同步到数据库。
 */
export async function deleteSearchHistory(keyword: string): Promise<void> {
  const trimmed = keyword.trim();
  if (!trimmed) return;

  // 访客（未登录）删除浏览器本地缓存中的单条记录
  if (isGuest()) {
    ensureGuestSearchHistoryStorageSync();
    const nextHistory = deleteGuestSearchHistory(trimmed);
    dispatchSearchHistoryUpdated(nextHistory);
    return;
  }

  // 立即更新缓存
  const cachedHistory = cacheManager.getCachedSearchHistory() || [];
  const newHistory = cachedHistory.filter((k) => k !== trimmed);
  cacheManager.cacheSearchHistory(newHistory);

  // 触发立即更新事件
  window.dispatchEvent(
    new CustomEvent('searchHistoryUpdated', {
      detail: newHistory,
    }),
  );

  // 异步同步到数据库
  try {
    await fetchWithAuth(
      `/api/searchhistory?keyword=${encodeURIComponent(trimmed)}`,
      {
        method: 'DELETE',
      },
    );
  } catch (err) {
    await handleDatabaseOperationFailure('searchHistory', err);
  }
}

/**
 * 将服务端返回的权威搜索历史同步写入客户端缓存并通知订阅者
 *（供登录后合并本地缓存成功回调使用）。
 */
export function syncAuthoritativeSearchHistory(history: string[]): void {
  if (typeof window === 'undefined' || isGuest()) return;
  const normalized = Array.isArray(history)
    ? history.slice(0, SEARCH_HISTORY_LIMIT)
    : [];
  cacheManager.cacheSearchHistory(normalized);
  dispatchSearchHistoryUpdated(normalized);
}
