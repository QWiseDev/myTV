'use client';

import type { SearchResult } from '@/lib/types';

export interface PlayHandoffEntry {
  detail?: SearchResult;
  sources?: SearchResult[];
  expiresAt: number;
}

const HANDOFF_TTL_MS = 60 * 1000;
const MAX_HANDOFF_ENTRIES = 20;

const sourceKeyHandoffMap = new Map<string, PlayHandoffEntry>();
const titleHandoffMap = new Map<string, PlayHandoffEntry>();

function pruneMap(map: Map<string, PlayHandoffEntry>, now: number): void {
  map.forEach((entry, key) => {
    if (entry.expiresAt <= now) {
      map.delete(key);
    }
  });
  while (map.size > MAX_HANDOFF_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function makeTitleKey(title: string, year?: string): string {
  const normalizedTitle = title.trim().toLowerCase();
  const normalizedYear =
    year && year.trim() && year.trim() !== 'unknown' ? year.trim() : '';
  return `${normalizedTitle}::${normalizedYear}`;
}

/**
 * 写入搜索页/卡片页跳转到 /play 的短时内存交接数据（TTL 60s）。
 * 读取时不立即删除（靠 TTL 过期），以兼容 React StrictMode 双挂载渲染。
 */
export function seedPlayHandoff(params: {
  source?: string;
  id?: string;
  title?: string;
  year?: string;
  detail?: SearchResult;
  sources?: SearchResult[];
}): void {
  const now = Date.now();
  const entry: PlayHandoffEntry = {
    ...(params.detail ? { detail: params.detail } : {}),
    ...(params.sources?.length ? { sources: params.sources } : {}),
    expiresAt: now + HANDOFF_TTL_MS,
  };

  if (!entry.detail && !entry.sources) return;

  const source = (params.source || params.detail?.source || '').trim();
  const id = (params.id || params.detail?.id || '').trim();
  if (source && id) {
    const key = `${source}+${id}`;
    if (sourceKeyHandoffMap.has(key)) sourceKeyHandoffMap.delete(key);
    sourceKeyHandoffMap.set(key, entry);
    pruneMap(sourceKeyHandoffMap, now);
  }

  const title = (params.title || params.detail?.title || '').trim();
  if (title) {
    const year = params.year || params.detail?.year;
    const tKey = makeTitleKey(title, year);
    if (titleHandoffMap.has(tKey)) titleHandoffMap.delete(tKey);
    titleHandoffMap.set(tKey, entry);
    if (year) {
      const noYearKey = makeTitleKey(title);
      if (!titleHandoffMap.has(noYearKey)) {
        titleHandoffMap.set(noYearKey, entry);
      }
    }
    pruneMap(titleHandoffMap, now);
  }
}

export function consumePlayHandoff(query: {
  source?: string;
  id?: string;
  title?: string;
  year?: string;
}): { detail?: SearchResult; sources?: SearchResult[] } | null {
  const now = Date.now();
  const source = (query.source || '').trim();
  const id = (query.id || '').trim();

  if (source && id) {
    const key = `${source}+${id}`;
    const hit = sourceKeyHandoffMap.get(key);
    if (hit) {
      if (hit.expiresAt > now) {
        return { detail: hit.detail, sources: hit.sources };
      }
      sourceKeyHandoffMap.delete(key);
    }
  }

  const title = (query.title || '').trim();
  if (title) {
    const exactKey = makeTitleKey(title, query.year);
    const fallbackKey = makeTitleKey(title);
    const hit =
      titleHandoffMap.get(exactKey) ?? titleHandoffMap.get(fallbackKey);
    if (hit) {
      if (hit.expiresAt > now) {
        return { detail: hit.detail, sources: hit.sources };
      }
      titleHandoffMap.delete(exactKey);
    }
  }

  return null;
}

export function clearPlayHandoffForTests(): void {
  sourceKeyHandoffMap.clear();
  titleHandoffMap.clear();
}
