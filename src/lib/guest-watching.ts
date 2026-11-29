export const GUEST_WATCHING_HASH_KEY = 'guest_watching';

/** 整 key 滑动 TTL（25 小时），覆盖 /api/admin/watching 的 24 小时展示窗口 */
export const GUEST_WATCHING_TTL_SECONDS = 25 * 60 * 60;

/** 同 IP 最多保留的访客活跃会话数，防止单 IP 用随机 visitorId 刷爆 Hash */
export const MAX_GUEST_WATCHING_PER_IP = 5;

/** 全站访客实时观看 Hash 条目上限 */
export const MAX_GUEST_WATCHING_TOTAL = 200;

export const GUEST_VISITOR_ID_REGEX = /^[A-Za-z0-9_-]{8,32}$/;

export interface GuestWatchingRecord {
  visitorId: string;
  ip: string;
  title: string;
  sourceName: string;
  index: number;
  totalEpisodes: number;
  playTime: number;
  totalTime: number;
  remarks?: string;
  saveTime: number;
}

export function buildGuestWatchingField(
  ip: string,
  visitorId?: string,
): string {
  return visitorId ? `${ip}#${visitorId}` : ip;
}

export function isValidGuestWatchingRecord(
  value: unknown,
): value is GuestWatchingRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<GuestWatchingRecord>;
  return (
    typeof r.ip === 'string' &&
    r.ip.length > 0 &&
    typeof r.title === 'string' &&
    r.title.length > 0 &&
    typeof r.sourceName === 'string' &&
    r.sourceName.length > 0 &&
    typeof r.index === 'number' &&
    Number.isFinite(r.index) &&
    r.index >= 1 &&
    typeof r.saveTime === 'number' &&
    Number.isFinite(r.saveTime)
  );
}
