'use client';

import { getAuthInfoFromBrowserCookie } from './auth';
import { findCrossKeySameShowRecords } from './play-record-merge';
import { resolvePlayRecordOriginalEpisodes } from './play-record-original-episodes';
import { generateStorageKey, parseStorageKey } from './storage-key';
import type { PlayRecord } from './types';

export const GUEST_PLAY_RECORDS_STORAGE_KEY = 'klmtv_guest_play_records_v1';
export const GUEST_VISITOR_ID_STORAGE_KEY = 'klmtv_guest_vid';
export const MAX_GUEST_PLAY_RECORDS = 100;

interface GuestPlayRecordsEnvelope {
  version: 1;
  updatedAt: number;
  records: Record<string, PlayRecord>;
}

// 隐私模式或存储配额不可用时的进程内兜底，防止播放进度读写抛错阻断播放
let memoryFallbackRecords: Record<string, PlayRecord> | null = null;
let memoryFallbackVisitorId: string | null = null;
let storageSyncInstalled = false;

export function isValidGuestPlayRecord(value: unknown): value is PlayRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<PlayRecord>;
  return (
    typeof r.title === 'string' &&
    r.title.trim().length > 0 &&
    typeof r.source_name === 'string' &&
    r.source_name.trim().length > 0 &&
    typeof r.index === 'number' &&
    Number.isFinite(r.index) &&
    r.index >= 1
  );
}

function sanitizeRecordsMap(raw: unknown): Record<string, PlayRecord> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, PlayRecord> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!parseStorageKey(key)) continue;
    if (!isValidGuestPlayRecord(value)) continue;
    const playTime =
      typeof value.play_time === 'number' && Number.isFinite(value.play_time)
        ? Math.max(0, value.play_time)
        : 0;
    const totalTime =
      typeof value.total_time === 'number' && Number.isFinite(value.total_time)
        ? Math.max(0, value.total_time)
        : 0;
    const totalEpisodes =
      typeof value.total_episodes === 'number' &&
      Number.isFinite(value.total_episodes) &&
      value.total_episodes >= 0
        ? Math.floor(value.total_episodes)
        : 1;
    const saveTime =
      typeof value.save_time === 'number' &&
      Number.isFinite(value.save_time) &&
      value.save_time > 0
        ? value.save_time
        : 0;
    result[key] = {
      ...value,
      cover: typeof value.cover === 'string' ? value.cover : '',
      year: typeof value.year === 'string' ? value.year : '',
      search_title:
        typeof value.search_title === 'string'
          ? value.search_title
          : value.title,
      index: Math.floor(value.index),
      total_episodes: totalEpisodes,
      play_time: playTime,
      total_time: totalTime,
      save_time: saveTime,
    };
  }
  return result;
}

function pruneRecordsByLimit(
  records: Record<string, PlayRecord>,
  limit: number,
): Record<string, PlayRecord> {
  const entries = Object.entries(records);
  if (entries.length <= limit) return records;
  entries.sort((a, b) => (b[1].save_time || 0) - (a[1].save_time || 0));
  return Object.fromEntries(entries.slice(0, limit));
}

function writeEnvelopeToStorage(records: Record<string, PlayRecord>): void {
  if (typeof window === 'undefined') return;
  let pruned = pruneRecordsByLimit(records, MAX_GUEST_PLAY_RECORDS);

  const attemptWrite = (data: Record<string, PlayRecord>): boolean => {
    const envelope: GuestPlayRecordsEnvelope = {
      version: 1,
      updatedAt: Date.now(),
      records: data,
    };
    window.localStorage.setItem(
      GUEST_PLAY_RECORDS_STORAGE_KEY,
      JSON.stringify(envelope),
    );
    return true;
  };

  try {
    attemptWrite(pruned);
    memoryFallbackRecords = null;
  } catch {
    // 配额超限时折半裁剪重试一次，仍失败则降级到内存
    try {
      const halfLimit = Math.max(
        10,
        Math.floor(Object.keys(pruned).length / 2),
      );
      pruned = pruneRecordsByLimit(pruned, halfLimit);
      attemptWrite(pruned);
      memoryFallbackRecords = null;
    } catch {
      memoryFallbackRecords = { ...pruned };
    }
  }
}

export function readGuestPlayRecords(): Record<string, PlayRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(GUEST_PLAY_RECORDS_STORAGE_KEY);
    if (!raw) {
      return memoryFallbackRecords ? { ...memoryFallbackRecords } : {};
    }
    const parsed = JSON.parse(raw) as Partial<GuestPlayRecordsEnvelope> | null;
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }
    const recordsObj =
      parsed.version === 1 && parsed.records ? parsed.records : parsed;
    return sanitizeRecordsMap(recordsObj);
  } catch {
    return memoryFallbackRecords ? { ...memoryFallbackRecords } : {};
  }
}

export function hasGuestPlayRecords(): boolean {
  return Object.keys(readGuestPlayRecords()).length > 0;
}

export function saveGuestPlayRecord(
  source: string,
  id: string,
  record: PlayRecord,
): Record<string, PlayRecord> {
  const key = generateStorageKey(source, id);
  const current = readGuestPlayRecords();
  if (!isValidGuestPlayRecord(record)) {
    return current;
  }

  const existing = current[key];
  const incomingSaveTime =
    typeof record.save_time === 'number' &&
    Number.isFinite(record.save_time) &&
    record.save_time > 0
      ? record.save_time
      : Date.now();

  if (existing && (existing.save_time || 0) > incomingSaveTime) {
    return current;
  }

  const mergeTargets = findCrossKeySameShowRecords(record, key, current);
  if (
    mergeTargets.some(
      (target) => (target.record.save_time || 0) > incomingSaveTime,
    )
  ) {
    return current;
  }

  const next: Record<string, PlayRecord> = { ...current };
  for (const target of mergeTargets) {
    delete next[target.key];
  }

  const finalRecord: PlayRecord = {
    ...record,
    douban_id: record.douban_id || existing?.douban_id,
    original_episodes: resolvePlayRecordOriginalEpisodes(existing, record),
    save_time: incomingSaveTime,
  };
  next[key] = finalRecord;

  const pruned = pruneRecordsByLimit(next, MAX_GUEST_PLAY_RECORDS);
  writeEnvelopeToStorage(pruned);
  return pruned;
}

export function deleteGuestPlayRecordByKey(
  key: string,
): Record<string, PlayRecord> {
  const current = readGuestPlayRecords();
  if (!(key in current)) return current;
  const next = { ...current };
  delete next[key];
  if (Object.keys(next).length === 0) {
    clearGuestPlayRecords();
    return {};
  }
  writeEnvelopeToStorage(next);
  return next;
}

export function deleteGuestPlayRecord(
  source: string,
  id: string,
): Record<string, PlayRecord> {
  return deleteGuestPlayRecordByKey(generateStorageKey(source, id));
}

export function clearGuestPlayRecords(): void {
  memoryFallbackRecords = null;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GUEST_PLAY_RECORDS_STORAGE_KEY);
  } catch {
    // 忽略隐私模式异常
  }
}

const VISITOR_ID_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{8,32}$/;

function generateVisitorId(): string {
  const length = 12;
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  ) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return Array.from(
      bytes,
      (b) => VISITOR_ID_CHARS[b % VISITOR_ID_CHARS.length],
    ).join('');
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out +=
      VISITOR_ID_CHARS[Math.floor(Math.random() * VISITOR_ID_CHARS.length)];
  }
  return out;
}

export function peekGuestVisitorId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(GUEST_VISITOR_ID_STORAGE_KEY);
    if (stored && VISITOR_ID_PATTERN.test(stored)) {
      return stored;
    }
  } catch {
    // 忽略异常走内存兜底
  }
  return memoryFallbackVisitorId;
}

export function getOrCreateGuestVisitorId(): string {
  const existing = peekGuestVisitorId();
  if (existing) return existing;
  const created = generateVisitorId();
  memoryFallbackVisitorId = created;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(GUEST_VISITOR_ID_STORAGE_KEY, created);
    } catch {
      // 隐私模式降级内存
    }
  }
  return created;
}

/**
 * 监听跨标签页 localStorage 变更：未登录态下同步派发 playRecordsUpdated，
 * 让首页 Banner、右上角历史与播放页在多标签页之间保持实时一致。
 */
export function ensureGuestPlayRecordsStorageSync(): void {
  if (typeof window === 'undefined' || storageSyncInstalled) return;
  storageSyncInstalled = true;
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== GUEST_PLAY_RECORDS_STORAGE_KEY && event.key !== null) {
      return;
    }
    if (getAuthInfoFromBrowserCookie()?.username) {
      return;
    }
    const latest = readGuestPlayRecords();
    window.dispatchEvent(
      new CustomEvent('playRecordsUpdated', {
        detail: latest,
      }),
    );
  });
}

export function resetGuestPlayRecordsMemoryFallbackForTest(): void {
  memoryFallbackRecords = null;
  memoryFallbackVisitorId = null;
}
