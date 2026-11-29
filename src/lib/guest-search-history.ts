'use client';

import { getAuthInfoFromBrowserCookie } from './auth';

export const GUEST_SEARCH_HISTORY_STORAGE_KEY = 'klmtv_guest_search_history_v1';
export const MAX_GUEST_SEARCH_HISTORY = 20;
export const MAX_GUEST_SEARCH_KEYWORD_LENGTH = 100;

interface GuestSearchHistoryEnvelope {
  version: 1;
  updatedAt: number;
  keywords: string[];
}

let memoryFallbackKeywords: string[] | null = null;
let storageSyncInstalled = false;

function normalizeKeyword(keyword: unknown): string {
  if (typeof keyword !== 'string') return '';
  return keyword.trim().slice(0, MAX_GUEST_SEARCH_KEYWORD_LENGTH);
}

function sanitizeKeywords(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const kw = normalizeKeyword(item);
    if (!kw || seen.has(kw)) continue;
    seen.add(kw);
    result.push(kw);
    if (result.length >= MAX_GUEST_SEARCH_HISTORY) break;
  }
  return result;
}

function writeKeywordsToStorage(keywords: string[]): void {
  if (typeof window === 'undefined') return;
  const cleaned = sanitizeKeywords(keywords);
  if (cleaned.length === 0) {
    clearGuestSearchHistory();
    return;
  }
  const envelope: GuestSearchHistoryEnvelope = {
    version: 1,
    updatedAt: Date.now(),
    keywords: cleaned,
  };
  try {
    window.localStorage.setItem(
      GUEST_SEARCH_HISTORY_STORAGE_KEY,
      JSON.stringify(envelope),
    );
    memoryFallbackKeywords = null;
  } catch {
    memoryFallbackKeywords = [...cleaned];
  }
}

export function readGuestSearchHistory(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(GUEST_SEARCH_HISTORY_STORAGE_KEY);
    if (!raw) {
      return memoryFallbackKeywords ? [...memoryFallbackKeywords] : [];
    }
    const parsed = JSON.parse(raw) as
      | Partial<GuestSearchHistoryEnvelope>
      | string[]
      | null;
    if (Array.isArray(parsed)) {
      return sanitizeKeywords(parsed);
    }
    if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray(parsed.keywords)
    ) {
      return sanitizeKeywords(parsed.keywords);
    }
    return [];
  } catch {
    return memoryFallbackKeywords ? [...memoryFallbackKeywords] : [];
  }
}

export function hasGuestSearchHistory(): boolean {
  return readGuestSearchHistory().length > 0;
}

export function addGuestSearchHistory(keyword: string): string[] {
  const normalized = normalizeKeyword(keyword);
  const current = readGuestSearchHistory();
  if (!normalized) return current;
  const next = [normalized, ...current.filter((k) => k !== normalized)].slice(
    0,
    MAX_GUEST_SEARCH_HISTORY,
  );
  writeKeywordsToStorage(next);
  return next;
}

export function deleteGuestSearchHistory(keyword: string): string[] {
  const normalized = normalizeKeyword(keyword);
  const current = readGuestSearchHistory();
  if (!normalized) return current;
  const next = current.filter((k) => k !== normalized);
  writeKeywordsToStorage(next);
  return next;
}

export function clearGuestSearchHistory(): void {
  memoryFallbackKeywords = null;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GUEST_SEARCH_HISTORY_STORAGE_KEY);
  } catch {
    // 忽略隐私模式异常
  }
}

/**
 * 监听跨标签页 localStorage 变更：未登录态下同步派发 searchHistoryUpdated。
 */
export function ensureGuestSearchHistoryStorageSync(): void {
  if (typeof window === 'undefined' || storageSyncInstalled) return;
  storageSyncInstalled = true;
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== GUEST_SEARCH_HISTORY_STORAGE_KEY && event.key !== null) {
      return;
    }
    if (getAuthInfoFromBrowserCookie()?.username) {
      return;
    }
    const latest = readGuestSearchHistory();
    window.dispatchEvent(
      new CustomEvent('searchHistoryUpdated', {
        detail: latest,
      }),
    );
  });
}

export function resetGuestSearchHistoryMemoryFallbackForTest(): void {
  memoryFallbackKeywords = null;
}
