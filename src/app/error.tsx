'use client';

import { useEffect, useState } from 'react';

const CHUNK_RELOAD_STORAGE_KEY = 'klmtv_chunk_error_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export function isChunkLoadLikeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: unknown; message?: unknown };
  const name = typeof err.name === 'string' ? err.name : '';
  const message = typeof err.message === 'string' ? err.message : '';
  return (
    name === 'ChunkLoadError' ||
    /Loading chunk [\w-]+ failed/i.test(message) ||
    /Failed to fetch dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) ||
    /Unable to preload CSS/i.test(message)
  );
}

/**
 * 站内客户端错误边界：
 * 1. 新版本部署上线后，已打开的旧标签页或 SW 缓存可能请求已失效的旧 chunk 触发 ChunkLoadError；
 *    此处通过 sessionStorage 15s 冷却守卫自动执行一次整页刷新以拉取最新清单，避免直接白屏报错；
 * 2. 其他运行时异常展示友好恢复界面与精简错误摘要，提供「重试」「刷新页面」「返回首页」操作。
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [autoReloading, setAutoReloading] = useState(false);

  useEffect(() => {
    console.error('[AppErrorBoundary] 捕获客户端异常:', error);
    if (!isChunkLoadLikeError(error) || typeof window === 'undefined') {
      return undefined;
    }

    let cancelled = false;
    try {
      const lastReloadRaw = window.sessionStorage.getItem(
        CHUNK_RELOAD_STORAGE_KEY,
      );
      const lastReloadAt = lastReloadRaw ? Number(lastReloadRaw) : 0;
      const now = Date.now();
      if (
        !Number.isFinite(lastReloadAt) ||
        now - lastReloadAt > CHUNK_RELOAD_COOLDOWN_MS
      ) {
        window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
        void Promise.resolve().then(() => {
          if (!cancelled) {
            setAutoReloading(true);
          }
        });
        window.location.reload();
      }
    } catch {
      // 隐私模式 sessionStorage 不可用时交由用户手动点击刷新
    }
    return () => {
      cancelled = true;
    };
  }, [error]);

  const errorSummary =
    [error?.name, error?.message].filter(Boolean).join(': ') ||
    '页面运行遇到未知异常';

  return (
    <div className='flex min-h-[70vh] w-full items-center justify-center px-4 py-12'>
      <div className='w-full max-w-md rounded-2xl border border-[#e5e8ee] bg-white p-6 text-center shadow-lg dark:border-[#3a3d44] dark:bg-[#1c1e24]'>
        <h2 className='text-lg font-semibold text-[#111214] dark:text-[#f5f7fc]'>
          {autoReloading ? '检测到站点已更新，正在刷新...' : '页面加载遇到异常'}
        </h2>
        <p className='mt-2 text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
          {autoReloading
            ? '正在重新加载最新资源，请稍候。'
            : '可能是版本刚更新或网络波动导致脚本加载中断，刷新页面通常即可恢复。'}
        </p>
        {!autoReloading && (
          <p className='mt-3 break-all rounded-lg bg-[#f4f6f9] px-3 py-2 text-left font-mono text-xs text-[#5c626c] dark:bg-[#111214] dark:text-[#9aa0ab]'>
            {errorSummary}
            {error?.digest ? ` (digest: ${error.digest})` : ''}
          </p>
        )}
        <div className='mt-5 flex items-center justify-center gap-3'>
          <button
            type='button'
            onClick={() => reset()}
            className='rounded-lg border border-[#d5d9e0] px-4 py-2 text-sm font-medium text-[#111214] transition-colors hover:bg-[#eef0f4] dark:border-[#464646] dark:text-[#f5f7fc] dark:hover:bg-[#292c33]'
          >
            重试
          </button>
          <button
            type='button'
            onClick={() => window.location.reload()}
            className='rounded-lg bg-[#00b84d] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#009940]'
          >
            刷新页面
          </button>
        </div>
      </div>
    </div>
  );
}
