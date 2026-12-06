import type { SlotUserData } from './types';

/**
 * kv-storage-base.db / redis-base.db / upstash.db 共享的纯函数工具。
 * 只放无状态的数据整形、错误识别与键名生成逻辑，不包含任何客户端连接细节。
 */

export class UserAlreadyExistsError extends Error {
  constructor(userName?: string) {
    super(userName ? `用户已存在: ${userName}` : '用户已存在');
    this.name = 'UserAlreadyExistsError';
  }
}

interface ErrorLike {
  message?: unknown;
  code?: unknown;
  name?: unknown;
}

const UPSTASH_COMMAND_ERROR_RE =
  /Command \d+ \[.*\] failed:|\b(ERR|WRONGTYPE|NOSCRIPT|CROSSSLOT|NOPERM|BUSYKEY|READONLY)\b/i;

export function isConnectionError(
  err: unknown,
  includeUpstash = false,
): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const { message, code, name } = err as ErrorLike;
  const msg = typeof message === 'string' ? message : '';
  return (
    msg.includes('Connection') ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('ENOTFOUND') ||
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    (includeUpstash &&
      name === 'UpstashError' &&
      !UPSTASH_COMMAND_ERROR_RE.test(msg))
  );
}

export function ensureString(value: unknown): string {
  return String(value);
}

export function ensureStringArray(value: readonly unknown[]): string[] {
  return value.map((item) => String(item));
}

export interface LoginStats {
  loginCount: number;
  firstLoginTime: number;
  lastLoginTime: number;
  lastLoginDate: number;
}

export function normalizeLoginStats(
  raw?: Partial<LoginStats> | null,
): LoginStats {
  return {
    loginCount: Number(raw?.loginCount || 0),
    firstLoginTime: Number(raw?.firstLoginTime || 0),
    lastLoginTime: Number(raw?.lastLoginTime || 0),
    lastLoginDate: Number(raw?.lastLoginDate || raw?.lastLoginTime || 0),
  };
}

/**
 * hash 字段值统一以 JSON 字符串编码。
 * 解码时兼容 upstash REST 客户端返回已解析非字符串值的情况。
 */
export function encodeHashValue(value: unknown): string {
  return JSON.stringify(value);
}

export function decodeHashValue(value: unknown): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    return value;
  }

  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

export function encodeHashObject(
  data: Record<string, unknown>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, encodeHashValue(value)]),
  );
}

export function decodeHashObject(data: Record<string, unknown>): SlotUserData {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, decodeHashValue(value)]),
  );
}

interface RankMemberRecord {
  member?: unknown;
  value?: unknown;
  0?: unknown;
}

/**
 * 兼容 ZADD/ZRANGE 返回的三种形态：
 * [member, score] 元组数组 / { member | value } 对象数组 / 扁平 member,score 交替数组
 */
export function parseRankMembers(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  if (raw.length > 0 && Array.isArray(raw[0])) {
    return raw.map((item) => String((item as unknown[])[0]));
  }

  if (raw.length > 0 && typeof raw[0] === 'object' && raw[0] !== null) {
    return (raw as RankMemberRecord[])
      .map((item) => item.member ?? item.value ?? item[0])
      .filter((member) => member !== undefined)
      .map(String);
  }

  const members: string[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    members.push(String(raw[i]));
  }
  return members;
}

// —— 老虎机排行键名与计分 ——
export type { SlotUserData };

export const SLOT_RANK_TYPES = ['coins', 'biggestWin', 'totalWins'];

export function getSlotRankScore(data: SlotUserData, type: string): number {
  return Number(data[type] || 0);
}

export function slotUserKey(userName: string): string {
  return `slot:user:${userName}`;
}

export function slotUsersKey(): string {
  return 'slot:users';
}

export function slotRankKey(type: string): string {
  return `slot:rank:${type}`;
}

export const SEARCH_HISTORY_LIMIT = 20;
