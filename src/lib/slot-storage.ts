import { db } from '@/lib/db';
import { managed, withLease } from '@/lib/deployment.server';

export const SLOT_DEFAULT_COINS = 1000;
export const SLOT_DATA_TTL_SECONDS = 86400 * 30;

export interface UnifiedSlotUserData {
  coins: number;
  totalSpins: number;
  totalWins: number;
  biggestWin: number;
  isBanned: boolean;
  banEndTime: number;
  lastSpinTime: number;
  initialCoins: number;
  createdTime: number;
  loseStreak: number;
  chestCount: number;
  specialSymbols: string[];
}

export class SlotStorageError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SlotStorageError';
  }
}

export function createDefaultSlotUserData(
  initialCoins = SLOT_DEFAULT_COINS,
): UnifiedSlotUserData {
  const now = Date.now();
  return {
    coins: initialCoins,
    totalSpins: 0,
    totalWins: 0,
    biggestWin: 0,
    isBanned: false,
    banEndTime: 0,
    lastSpinTime: 0,
    initialCoins,
    createdTime: now,
    loseStreak: 0,
    chestCount: 0,
    specialSymbols: [],
  };
}

export function normalizeSlotUserData(
  data: Partial<UnifiedSlotUserData> | null | undefined,
): UnifiedSlotUserData {
  const base = createDefaultSlotUserData();
  const specialSymbols = data?.specialSymbols;
  return {
    ...base,
    ...(data || {}),
    specialSymbols: Array.isArray(specialSymbols) ? specialSymbols : [],
  };
}

const slotUserLocks = new Map<string, Promise<void>>();

/**
 * 跨所有老虎机路由（spin / user / admin）共享的用户级互斥锁；
 * 多实例受管部署（managed）下额外叠加分布式租约锁，防止跨节点并发读写双花或余额覆盖。
 */
export async function withSlotUserLock<T>(
  username: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = slotUserLocks.get(username) ?? Promise.resolve();
  const waitForPrevious = previous.catch(() => undefined);
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = waitForPrevious.then(() => current);
  slotUserLocks.set(username, tail);

  await waitForPrevious;
  try {
    if (!managed()) return await task();
    const leased = await withLease(
      `slot:${username}`,
      async () => ({ value: await task() }),
      8000,
    );
    if (!leased) {
      throw new SlotStorageError('操作过于频繁，请稍后重试');
    }
    return leased.value;
  } finally {
    release();
    if (slotUserLocks.get(username) === tail) {
      slotUserLocks.delete(username);
    }
  }
}

/**
 * 读取用户老虎机数据：Redis 异常必须向上抛出（由调用方返回 503），
 * 绝不吞错返回默认值，避免瞬时故障后写回默认值清零真实余额。
 */
export async function getUserSlotData(
  userName: string,
): Promise<UnifiedSlotUserData> {
  try {
    const data = await db.getSlotUserData(userName);
    if (data) {
      return normalizeSlotUserData(data as Partial<UnifiedSlotUserData>);
    }
    return createDefaultSlotUserData();
  } catch (error) {
    console.error('获取用户老虎机数据失败:', error);
    throw new SlotStorageError('存储服务暂不可用，请稍后重试', {
      cause: error,
    });
  }
}

/**
 * 持久化用户老虎机数据：写入失败必须抛错，不允许吞错后对前端返回成功。
 */
export async function saveUserSlotData(
  userName: string,
  data: UnifiedSlotUserData,
): Promise<void> {
  try {
    await db.setSlotUserData(userName, data, SLOT_DATA_TTL_SECONDS);
  } catch (error) {
    console.error('保存用户老虎机数据失败:', error);
    throw new SlotStorageError('保存老虎机数据失败，请稍后重试', {
      cause: error,
    });
  }
}
