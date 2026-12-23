import type { NextRequest } from 'next/server';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

// 缓存不可用时仍保留故障前的本机计数。
const windows = new Map<string, { timestamps: number[]; windowMs: number }>();

const MAX_TRACKED_KEYS = 5000;

function pruneWindow(timestamps: number[], windowMs: number, now: number) {
  const valid = now - windowMs;
  while (timestamps.length > 0 && timestamps[0] <= valid) {
    timestamps.shift();
  }
}

function sweepAndBound(now: number) {
  windows.forEach((entry, key) => {
    pruneWindow(entry.timestamps, entry.windowMs, now);
    if (entry.timestamps.length === 0) {
      windows.delete(key);
    }
  });
  // 若清理过期项后仍超过容量上限，按 FIFO 淘汰最早插入的键，避免后续每次请求全表扫描或 OOM
  while (windows.size > MAX_TRACKED_KEYS) {
    const oldestKey = windows.keys().next().value;
    if (oldestKey === undefined) break;
    windows.delete(oldestKey);
  }
}

function getTimestamps(key: string, windowMs: number, now: number): number[] {
  let entry = windows.get(key);
  if (!entry) {
    entry = { timestamps: [], windowMs };
    windows.set(key, entry);
  } else {
    entry.windowMs = windowMs;
  }
  pruneWindow(entry.timestamps, windowMs, now);
  return entry.timestamps;
}

/** 检查并不记录事件：超过 limit 时返回 allowed=false 与建议重试秒数 */
export function peekRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  const timestamps = getTimestamps(key, windowMs, now);
  if (timestamps.length >= limit) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((timestamps[0] + windowMs - now) / 1000),
    );
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }
  return {
    allowed: true,
    remaining: limit - timestamps.length,
    retryAfterSeconds: 0,
  };
}

/** 检查并记录一次事件 */
export function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const result = peekRateLimit(key, limit, windowMs);
  if (!result.allowed) {
    return result;
  }
  const now = Date.now();
  windows.get(key)?.timestamps.push(now);
  if (windows.size > MAX_TRACKED_KEYS) {
    sweepAndBound(now);
  }
  return result;
}

/** 仅记录一次事件（如登录失败） */
export function recordRateLimitEvent(key: string, windowMs: number): void {
  const now = Date.now();
  const timestamps = getTimestamps(key, windowMs, now);
  timestamps.push(now);
  if (windows.size > MAX_TRACKED_KEYS) {
    sweepAndBound(now);
  }
}

/** 清除指定键的计数（如登录成功后清空失败记录） */
export function resetRateLimit(...keys: (string | null | undefined)[]): void {
  for (const key of keys) {
    if (key) {
      windows.delete(key);
    }
  }
}

const SAFE_IP_RE = /^[0-9a-fA-F:.]{2,45}$/;

function normalizeCandidateIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^\[|\]$/g, '');
  if (!trimmed || !SAFE_IP_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * 从代理头解析客户端 IP：
 * - 若配置了 TRUSTED_IP_HEADER（如 x-forwarded-for / cf-connecting-ip / x-real-ip），仅信任该头
 * - 默认优先使用边缘/反代覆盖的 cf-connecting-ip 与 x-real-ip（并校验 IP 字符集避免键注入）
 * - 对于 x-forwarded-for，从右向左按 TRUSTED_PROXY_HOPS（默认 1）取最近可信代理追加的 IP，
 *   防止客户端在左侧伪造 X-Forwarded-For 绕过限流或 IP 白名单
 */
export function getClientIp(req: Request | NextRequest): string {
  const trustedHeader = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();

  const readForwarded = (): string | null => {
    const forwarded = req.headers.get('x-forwarded-for');
    if (!forwarded) return null;
    const parts = forwarded
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (parts.length === 0) return null;
    const parsedHops = Number.parseInt(
      process.env.TRUSTED_PROXY_HOPS || '1',
      10,
    );
    const trustedHops =
      Number.isFinite(parsedHops) && parsedHops >= 1 ? parsedHops : 1;
    const index = Math.max(0, parts.length - trustedHops);
    return normalizeCandidateIp(parts[index]);
  };

  if (trustedHeader === 'x-forwarded-for') {
    return readForwarded() ?? 'unknown';
  }
  if (trustedHeader === 'cf-connecting-ip' || trustedHeader === 'x-real-ip') {
    return normalizeCandidateIp(req.headers.get(trustedHeader)) ?? 'unknown';
  }

  const cfIp = normalizeCandidateIp(req.headers.get('cf-connecting-ip'));
  if (cfIp) {
    return cfIp;
  }
  const realIp = normalizeCandidateIp(req.headers.get('x-real-ip'));
  if (realIp) {
    return realIp;
  }
  return readForwarded() ?? 'unknown';
}
