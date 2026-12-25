import { policy } from '@/lib/deployment.server';

let activeSearches = 0;
const queuedSearches: Array<() => void> = [];

function releaseSearchSlot(): void {
  const next = queuedSearches.shift();
  if (next) {
    // 直接将槽位移交给队头，避免微任务恢复前被新请求插队导致并发超限
    next();
  } else {
    activeSearches = Math.max(0, activeSearches - 1);
  }
}

export async function limitedSearch<T>(
  signal: AbortSignal,
  load: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const { concurrency: rawConcurrency } = await policy();
  // 下限钳制为 1，防止错误配置 0/负数/NaN 导致所有搜索永久排队死锁
  const concurrency = Math.max(
    1,
    Number.isFinite(rawConcurrency) ? Math.floor(rawConcurrency) : 1,
  );
  signal.throwIfAborted();
  if (activeSearches >= concurrency) {
    await new Promise<void>((resolve, reject) => {
      const onWake = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const index = queuedSearches.indexOf(onWake);
        if (index >= 0) {
          queuedSearches.splice(index, 1);
        }
        reject(signal.reason);
      };
      queuedSearches.push(onWake);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  } else {
    activeSearches++;
  }
  try {
    signal.throwIfAborted();
    return await load(signal);
  } finally {
    releaseSearchSlot();
  }
}
