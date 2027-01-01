import { db } from '@/lib/db';

// 用户 IP 映射 TTL：对齐实时观看 24 小时展示窗口
const USER_IP_TTL_SECONDS = 24 * 60 * 60;
// 进程内写入节流窗口（10 分钟）：同一用户同 IP 高频心跳不重复写 KV
const USER_IP_WRITE_THROTTLE_MS = 10 * 60 * 1000;
const MAX_TRACKED_USER_IPS = 2000;

const recentUserIpWrites = new Map<string, { ip: string; writtenAt: number }>();

export function resetUserIpWriteCacheForTests(): void {
  recentUserIpWrites.clear();
}

export async function recordUserIpThrottled(
  username: string,
  ip: string | null | undefined,
): Promise<boolean> {
  if (!ip || typeof db.setCache !== 'function') {
    return false;
  }

  const now = Date.now();
  const prev = recentUserIpWrites.get(username);
  if (
    prev &&
    prev.ip === ip &&
    now - prev.writtenAt < USER_IP_WRITE_THROTTLE_MS
  ) {
    return false;
  }

  // 写入失败不影响主流程，仅记录节流状态于写入成功后
  await db.setCache(`user_ip:${username}`, ip, USER_IP_TTL_SECONDS);
  if (typeof db.setCacheHashField === 'function') {
    try {
      await db.setCacheHashField(
        'watching:latest-ip',
        username,
        ip,
        USER_IP_TTL_SECONDS,
      );
    } catch (error) {
      console.warn('更新实时观看 IP 索引失败:', error);
    }
  }

  if (recentUserIpWrites.has(username)) {
    recentUserIpWrites.delete(username);
  }
  recentUserIpWrites.set(username, { ip, writtenAt: now });
  while (recentUserIpWrites.size > MAX_TRACKED_USER_IPS) {
    const oldestKey = recentUserIpWrites.keys().next().value;
    if (oldestKey === undefined) break;
    recentUserIpWrites.delete(oldestKey);
  }
  return true;
}
