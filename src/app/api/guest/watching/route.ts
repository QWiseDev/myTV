import { NextRequest, NextResponse } from 'next/server';

import { db } from '@/lib/db';
import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import { requireGuestAccessOrResponse } from '@/lib/guest-source';
import {
  buildGuestWatchingField,
  GUEST_VISITOR_ID_REGEX,
  GUEST_WATCHING_HASH_KEY,
  GUEST_WATCHING_TTL_SECONDS,
  type GuestWatchingRecord,
  isValidGuestWatchingRecord,
  MAX_GUEST_WATCHING_PER_IP,
  MAX_GUEST_WATCHING_TOTAL,
} from '@/lib/guest-watching';
import { getClientIp } from '@/lib/rate-limit';
import { checkSharedRateLimit } from '@/lib/rate-limit.server';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
};

const HEARTBEAT_RATE_LIMIT = 20;
const HEARTBEAT_RATE_WINDOW_MS = 60 * 1000;
const WATCHING_WINDOW_MS = 24 * 60 * 60 * 1000;
// 访客心跳只需间隔清理一次，避免把整个 Hash 频繁读回应用层。
const GUEST_WATCHING_CLEANUP_INTERVAL_MS = 60 * 1000;
let guestWatchingCleanupAt = 0;

export function resetGuestWatchingCleanupThrottleForTests(): void {
  guestWatchingCleanupAt = 0;
}

function shouldCleanupGuestWatching(now: number): boolean {
  if (
    now >= guestWatchingCleanupAt &&
    now - guestWatchingCleanupAt < GUEST_WATCHING_CLEANUP_INTERVAL_MS
  ) {
    return false;
  }
  guestWatchingCleanupAt = now;
  return true;
}

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeNonNegativeInt(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

/**
 * POST /api/guest/watching
 * 访客播放进度心跳上报：供管理端 /play-stats 实时观看面板按 IP 查看访客正在观看的内容。
 * 服务端权威提取来源 IP 与 saveTime，单 IP 限速 + 会话上限保护。
 */
export async function POST(request: NextRequest) {
  try {
    // 已登录用户走 /api/playrecords 上报，跳过访客表避免双重记录
    const user = await resolveActiveRequestUser(request);
    if (user) {
      return NextResponse.json(
        { ok: true, skipped: true },
        { status: 200, headers: NO_CACHE_HEADERS },
      );
    }

    // 访客心跳：管理页关闭「访客访问」后不再收集
    const guestDenied = await requireGuestAccessOrResponse(null);
    if (guestDenied) return guestDenied;

    const ip = getClientIp(request);
    const rate = await checkSharedRateLimit(
      `guest:watching:${ip}`,
      HEARTBEAT_RATE_LIMIT,
      HEARTBEAT_RATE_WINDOW_MS,
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { error: '请求过于频繁' },
        {
          status: 429,
          headers: {
            ...NO_CACHE_HEADERS,
            'Retry-After': String(rate.retryAfterSeconds),
          },
        },
      );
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

    const raw = body as Record<string, unknown>;
    const rawVisitorId =
      typeof raw.visitorId === 'string' ? raw.visitorId.trim() : '';
    const visitorId = GUEST_VISITOR_ID_REGEX.test(rawVisitorId)
      ? rawVisitorId
      : '';
    const title = sanitizeString(raw.title, 120);
    const sourceName = sanitizeString(raw.sourceName, 60);
    const index = sanitizeNonNegativeInt(raw.index, 0);
    const totalEpisodes = sanitizeNonNegativeInt(raw.totalEpisodes, 0);
    const playTime = sanitizeNonNegativeInt(raw.playTime, 0);
    const totalTime = sanitizeNonNegativeInt(raw.totalTime, 0);
    const remarks = sanitizeString(raw.remarks, 60);

    if (!title || !sourceName || index < 1) {
      return NextResponse.json(
        { error: 'Invalid watching payload' },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }

    const now = Date.now();
    const field = buildGuestWatchingField(ip, visitorId);
    const entry: GuestWatchingRecord = {
      visitorId,
      ip,
      title,
      sourceName,
      index,
      totalEpisodes,
      playTime,
      totalTime,
      ...(remarks ? { remarks } : {}),
      saveTime: now,
    };

    // 单 IP 会话数上限 & 全站总条数上限清理。
    // 心跳写入本身不依赖整表扫描，整个进程每分钟最多扫描一次；管理端读取时仍会清理过期条目。
    if (typeof db.upsertGuestWatching === 'function') {
      await db.upsertGuestWatching(
        GUEST_WATCHING_HASH_KEY,
        field,
        entry,
        GUEST_WATCHING_TTL_SECONDS,
        now,
        WATCHING_WINDOW_MS,
        MAX_GUEST_WATCHING_PER_IP,
        MAX_GUEST_WATCHING_TOTAL,
      );
    } else {
      if (shouldCleanupGuestWatching(now)) {
        try {
          const existing = await db.getCacheHash(GUEST_WATCHING_HASH_KEY);
          const validEntries: Array<[string, GuestWatchingRecord]> = [];
          const toDelete: string[] = [];

          for (const [k, v] of Object.entries(existing)) {
            if (k === field) continue;
            if (
              !isValidGuestWatchingRecord(v) ||
              now - v.saveTime > WATCHING_WINDOW_MS
            ) {
              toDelete.push(k);
              continue;
            }
            validEntries.push([k, v]);
          }

          // 同 IP 超过上限时淘汰最旧会话
          const sameIp = validEntries
            .filter(([, v]) => v.ip === ip)
            .sort((a, b) => b[1].saveTime - a[1].saveTime);
          if (sameIp.length >= MAX_GUEST_WATCHING_PER_IP) {
            for (const [k] of sameIp.slice(MAX_GUEST_WATCHING_PER_IP - 1)) {
              toDelete.push(k);
            }
          }

          // 全站总条数上限保护
          const deletedSet = new Set(toDelete);
          const remaining = validEntries
            .filter(([k]) => !deletedSet.has(k))
            .sort((a, b) => b[1].saveTime - a[1].saveTime);
          if (remaining.length >= MAX_GUEST_WATCHING_TOTAL) {
            for (const [k] of remaining.slice(MAX_GUEST_WATCHING_TOTAL - 1)) {
              toDelete.push(k);
            }
          }

          if (toDelete.length > 0) {
            if (typeof db.deleteCacheHashFields === 'function') {
              await db.deleteCacheHashFields(GUEST_WATCHING_HASH_KEY, toDelete);
            } else {
              await Promise.all(
                toDelete.map((item) =>
                  db.deleteCacheHashField(GUEST_WATCHING_HASH_KEY, item),
                ),
              );
            }
          }
        } catch (cleanupErr) {
          console.warn('清理访客实时观看过期条目失败:', cleanupErr);
        }
      }
      await db.setCacheHashField(
        GUEST_WATCHING_HASH_KEY,
        field,
        entry,
        GUEST_WATCHING_TTL_SECONDS,
      );
    }

    return NextResponse.json(
      { ok: true },
      { status: 200, headers: NO_CACHE_HEADERS },
    );
  } catch (err) {
    console.error('上报访客观看进度失败:', err);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500, headers: NO_CACHE_HEADERS },
    );
  }
}

/**
 * DELETE /api/guest/watching
 * 访客登录成功后主动清除当前浏览器残留的访客在线记录（按当前请求 IP + visitorId 精准匹配）。
 */
export async function DELETE(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rate = await checkSharedRateLimit(
      `guest:watching-del:${ip}`,
      HEARTBEAT_RATE_LIMIT,
      HEARTBEAT_RATE_WINDOW_MS,
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { ok: false },
        { status: 429, headers: NO_CACHE_HEADERS },
      );
    }

    const { searchParams } = new URL(request.url);
    const rawVisitorId = (searchParams.get('visitorId') || '').trim();
    const visitorId = GUEST_VISITOR_ID_REGEX.test(rawVisitorId)
      ? rawVisitorId
      : '';
    const field = buildGuestWatchingField(ip, visitorId);

    await db.deleteCacheHashField(GUEST_WATCHING_HASH_KEY, field);
    return NextResponse.json(
      { ok: true },
      { status: 200, headers: NO_CACHE_HEADERS },
    );
  } catch (err) {
    console.warn('清理访客实时观看记录失败:', err);
    return NextResponse.json(
      { ok: false },
      { status: 200, headers: NO_CACHE_HEADERS },
    );
  }
}
