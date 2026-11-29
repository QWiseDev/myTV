/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { findCrossKeySameShowRecords } from '@/lib/play-record-merge';
import { serializePlayRecordMutation } from '@/lib/play-record-serialization';
import { hasFutureSaveTime } from '@/lib/play-stats-shared';
import { parseStorageKey } from '@/lib/storage-key';
import type { PlayRecord } from '@/lib/types';
import { ensureUserAccessOrResponse } from '@/lib/user-access';
import { invalidateWatchingUpdatesForUser } from '@/lib/watching-updates-cache';

export const runtime = 'nodejs';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
};

const MAX_MERGE_PLAY_RECORDS = 100;
const MAX_MERGE_SEARCH_KEYWORDS = 20;
const MAX_KEYWORD_LENGTH = 100;

function isValidIncomingRecord(value: unknown): value is PlayRecord {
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

function sanitizeSearchKeywords(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const kw = item.trim().slice(0, MAX_KEYWORD_LENGTH);
    if (!kw || seen.has(kw)) continue;
    seen.add(kw);
    result.push(kw);
    if (result.length >= MAX_MERGE_SEARCH_KEYWORDS) break;
  }
  return result;
}

/**
 * POST /api/user/merge-guest-cache
 * 登录后批量合并访客浏览器本地缓存（播放记录 + 搜索历史）：
 * - 播放记录在单用户串行锁内合并，对客户端 save_time 做 <= serverNow 安全钳制，
 *   支持跨源同名去重与未来脏时间戳自愈；
 * - 搜索历史按最近搜索顺序逆序入队，复用 db.addSearchHistory 自动去重并截断 20 条。
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireUser(request);
    if (!auth.authInfo) return auth.response;
    const authInfo = auth.authInfo;

    const guardResult = await ensureUserAccessOrResponse(
      authInfo.username,
      authInfo.timestamp,
    );
    if ('response' in guardResult) {
      return guardResult.response;
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON body' },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }

    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }

    const { playRecords: rawPlayRecords, searchHistory: rawSearchHistory } =
      body as {
        playRecords?: Record<string, unknown>;
        searchHistory?: unknown;
      };

    const username = authInfo.username;
    const responsePayload: {
      success: true;
      playRecords?: {
        merged: number;
        skipped: number;
        records: Record<string, PlayRecord>;
      };
      searchHistory?: {
        merged: number;
        history: string[];
      };
    } = { success: true };

    if (
      rawPlayRecords &&
      typeof rawPlayRecords === 'object' &&
      !Array.isArray(rawPlayRecords) &&
      Object.keys(rawPlayRecords).length > 0
    ) {
      responsePayload.playRecords = await serializePlayRecordMutation(
        username,
        async () => {
          const serverNow = Date.now();
          const working: Record<string, PlayRecord> = {
            ...(await db.getAllPlayRecords(username)),
          };

          const candidates: Array<{
            key: string;
            source: string;
            id: string;
            record: PlayRecord;
            clampedSaveTime: number;
          }> = [];

          for (const [key, rawRecord] of Object.entries(rawPlayRecords)) {
            if (candidates.length >= MAX_MERGE_PLAY_RECORDS) break;
            const parsed = parseStorageKey(key);
            if (!parsed) continue;
            if (!isValidIncomingRecord(rawRecord)) continue;

            const clampedSaveTime =
              typeof rawRecord.save_time === 'number' &&
              Number.isFinite(rawRecord.save_time) &&
              rawRecord.save_time > 0
                ? Math.min(Math.floor(rawRecord.save_time), serverNow)
                : serverNow;

            candidates.push({
              key,
              source: parsed.source,
              id: parsed.id,
              record: rawRecord,
              clampedSaveTime,
            });
          }

          // 按时间升序合并，确保同作品多条本地记录以最新为准
          candidates.sort((a, b) => a.clampedSaveTime - b.clampedSaveTime);

          let merged = 0;
          let skipped = 0;

          for (const item of candidates) {
            const existing = working[item.key] ?? null;
            const mergeTargets = findCrossKeySameShowRecords(
              item.record,
              item.key,
              working,
            );

            const hasNewerCloud =
              (existing !== null &&
                !hasFutureSaveTime(existing, serverNow) &&
                (existing.save_time ?? 0) >= item.clampedSaveTime) ||
              mergeTargets.some(
                (target) =>
                  !hasFutureSaveTime(target.record, serverNow) &&
                  (target.record.save_time ?? 0) >= item.clampedSaveTime,
              );

            if (hasNewerCloud) {
              skipped += 1;
              continue;
            }

            for (const target of mergeTargets) {
              const parsedTarget = parseStorageKey(target.key);
              if (!parsedTarget) continue;
              await db.deletePlayRecord(
                username,
                parsedTarget.source,
                parsedTarget.id,
              );
              delete working[target.key];
            }

            const totalEpisodes =
              typeof item.record.total_episodes === 'number' &&
              Number.isFinite(item.record.total_episodes) &&
              item.record.total_episodes >= 0
                ? Math.floor(item.record.total_episodes)
                : 1;
            const playTime =
              typeof item.record.play_time === 'number' &&
              Number.isFinite(item.record.play_time)
                ? Math.max(0, Math.floor(item.record.play_time))
                : 0;
            const totalTime =
              typeof item.record.total_time === 'number' &&
              Number.isFinite(item.record.total_time)
                ? Math.max(0, Math.floor(item.record.total_time))
                : 0;

            const originalEpisodes =
              item.record.original_episodes !== undefined &&
              item.record.original_episodes !== null
                ? item.record.original_episodes
                : existing?.original_episodes ||
                  existing?.total_episodes ||
                  totalEpisodes;

            const finalRecord: PlayRecord = {
              title: item.record.title.trim(),
              source_name: item.record.source_name.trim(),
              cover:
                typeof item.record.cover === 'string' ? item.record.cover : '',
              year:
                typeof item.record.year === 'string' ? item.record.year : '',
              douban_id: item.record.douban_id || existing?.douban_id,
              index: Math.floor(item.record.index),
              total_episodes: totalEpisodes,
              original_episodes: originalEpisodes,
              play_time: playTime,
              total_time: totalTime,
              save_time: item.clampedSaveTime,
              search_title:
                typeof item.record.search_title === 'string' &&
                item.record.search_title.trim()
                  ? item.record.search_title.trim()
                  : item.record.title.trim(),
              ...(typeof item.record.remarks === 'string' && item.record.remarks
                ? { remarks: item.record.remarks }
                : {}),
            };

            await db.savePlayRecord(
              username,
              item.source,
              item.id,
              finalRecord,
            );
            working[item.key] = finalRecord;
            merged += 1;
          }

          if (merged > 0) {
            try {
              await invalidateWatchingUpdatesForUser(username);
            } catch (invErr) {
              console.warn('合并后失效追更缓存失败:', invErr);
            }
          }

          return {
            merged,
            skipped,
            records: working,
          };
        },
      );
    }

    const cleanedKeywords = sanitizeSearchKeywords(rawSearchHistory);
    if (cleanedKeywords.length > 0) {
      // 逆序入队，保证本地最近搜索词排在最前并自动去重截断至 20 条
      for (let i = cleanedKeywords.length - 1; i >= 0; i -= 1) {
        await db.addSearchHistory(username, cleanedKeywords[i]);
      }
      const history = await db.getSearchHistory(username);
      responsePayload.searchHistory = {
        merged: cleanedKeywords.length,
        history,
      };
    }

    return NextResponse.json(responsePayload, {
      status: 200,
      headers: NO_CACHE_HEADERS,
    });
  } catch (err) {
    console.error('合并访客本地缓存失败:', err);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500, headers: NO_CACHE_HEADERS },
    );
  }
}
