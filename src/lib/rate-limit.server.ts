import { db } from './db';
import { withAbortableTimeout } from './promise-timeout';
import { consumeRateLimit, peekRateLimit, resetRateLimit } from './rate-limit';

// 共享计数优先，确保另一实例成功登录后也能立即解除失败锁定。
export async function checkSharedRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  action: 'consume' | 'peek' | 'reset' = 'consume',
) {
  const local =
    action === 'consume'
      ? consumeRateLimit(key, limit, windowMs)
      : peekRateLimit(key, limit, windowMs);
  if (action === 'reset') resetRateLimit(key);
  try {
    const retryAfterSeconds = await withAbortableTimeout(
      () => db.rateWindow(key, action, limit, windowMs),
      1500,
    );
    return { allowed: retryAfterSeconds === 0, retryAfterSeconds };
  } catch {
    return local;
  }
}
