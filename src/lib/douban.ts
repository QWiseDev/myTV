import { fetchDoubanWithVerification } from './douban-anti-crawler';
import { withAbortableTimeout } from './promise-timeout';

// 用户代理池
const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
];

// 请求限制器 - 按预约时间戳串行错峰，防止并发穿透限流窗口
let nextRequestSlotAt = 0;
const MIN_REQUEST_INTERVAL = 500; // 减少到500ms，更快响应

export function getRandomUserAgent(): string {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

// 智能延时：根据URL类型调整延时
function getSmartDelay(url: string): { min: number; max: number } {
  // 移动端API通常更宽松，可以减少延时
  if (url.includes('m.douban.com')) {
    return { min: 100, max: 400 }; // 移动端API：100-400ms
  }
  // 桌面端API需要更谨慎
  if (url.includes('movie.douban.com')) {
    return { min: 300, max: 800 }; // 桌面端API：300-800ms
  }
  return { min: 200, max: 500 }; // 默认：200-500ms
}

function getAbortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) {
    return signal.reason;
  }

  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw getAbortReason(signal);
  }
}

function waitForDelay(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);

  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      clearTimeout(timeoutId);
      cleanup();
      reject(getAbortReason(signal));
    };
    const timeoutId = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function smartRandomDelay(url: string, signal?: AbortSignal): Promise<void> {
  const { min, max } = getSmartDelay(url);
  const delayMs = Math.floor(Math.random() * (max - min + 1)) + min;
  return waitForDelay(delayMs, signal);
}

async function reserveDoubanRequestSlot(signal?: AbortSignal): Promise<void> {
  const now = Date.now();
  const scheduledAt = Math.max(now, nextRequestSlotAt);
  nextRequestSlotAt = scheduledAt + MIN_REQUEST_INTERVAL;
  const waitMs = scheduledAt - now;
  if (waitMs > 0) {
    await waitForDelay(waitMs, signal);
  }
}

/**
 * 通用的豆瓣数据获取函数
 * @param url 请求的URL
 * @returns Promise<T> 返回指定类型的数据
 */
export async function fetchDoubanData<T>(
  url: string,
  signal?: AbortSignal,
): Promise<T> {
  throwIfAborted(signal);

  // 请求限流：同步预约下一个请求槽位，确保并发调用也严格错峰间隔
  await reserveDoubanRequestSlot(signal);

  // 智能延时：根据API类型调整
  await smartRandomDelay(url, signal);
  throwIfAborted(signal);

  return withAbortableTimeout(
    async (requestSignal) => {
      const response = await fetchDoubanWithVerification(url, {
        signal: requestSignal,
        headers: {
          'User-Agent': getRandomUserAgent(),
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://movie.douban.com/',
          // 随机添加Origin，但概率更低以减少复杂性
          ...(Math.random() > 0.8
            ? { Origin: 'https://movie.douban.com' }
            : {}),
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP error! Status: ${response.status}`);
      }

      return await response.json();
    },
    10000,
    signal,
  );
}
