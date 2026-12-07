'use client';

import {
  AlertCircle,
  CheckCircle,
  CloudUpload,
  History,
  Loader2,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import {
  syncAuthoritativePlayRecords,
  syncAuthoritativeSearchHistory,
} from '@/lib/db.client';
import {
  clearGuestPlayRecords,
  peekGuestVisitorId,
  readGuestPlayRecords,
} from '@/lib/guest-play-records';
import {
  clearGuestSearchHistory,
  readGuestSearchHistory,
} from '@/lib/guest-search-history';
import { AUTH_STATE_CHANGED_EVENT } from '@/lib/login-modal';
import type { PlayRecord } from '@/lib/types';
import { useScrollLock } from '@/hooks/useScrollLock';

const SKIP_ROUTES = new Set(['/login', '/register', '/warning']);
const DISMISS_SESSION_PREFIX = 'klmtv_guest_merge_dismissed:';
const PREVIEW_RECORD_LIMIT = 4;
const PREVIEW_KEYWORD_LIMIT = 6;

interface MergeResponse {
  success?: boolean;
  error?: string;
  playRecords?: {
    merged: number;
    skipped: number;
    records: Record<string, PlayRecord>;
  };
  searchHistory?: {
    merged: number;
    history: string[];
  };
}

function getDismissKey(username: string): string {
  return `${DISMISS_SESSION_PREFIX}${username}`;
}

function isDismissedForSession(username: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(getDismissKey(username)) === '1';
  } catch {
    return false;
  }
}

function markDismissedForSession(username: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(getDismissKey(username), '1');
  } catch {
    // 忽略隐私模式异常
  }
}

/**
 * 登录后全局合并提示组件（挂载于 RootLayout）：
 * 1. 检测到已登录且存在未合并的访客本地缓存（播放记录 / 搜索历史）时弹窗询问；
 * 2. 确认合并后一次性同步至云端并清理本地缓存，同时刷新客户端内存快照与订阅视图；
 * 3. 登录态首次检测时顺带注销当前浏览器的访客实时观看心跳，避免管理端重复显示。
 */
export default function GuestCacheMergePrompt() {
  const pathname = usePathname();
  const [username, setUsername] = useState<string | null>(null);
  const [guestRecords, setGuestRecords] = useState<Record<string, PlayRecord>>(
    {},
  );
  const [guestKeywords, setGuestKeywords] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const clearedVisitorWatchingRef = useRef(false);

  const checkPendingGuestCache = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (SKIP_ROUTES.has(pathname)) {
      setOpen(false);
      return;
    }

    const currentUser = getAuthInfoFromBrowserCookie()?.username || null;
    if (!currentUser) {
      setUsername(null);
      setOpen(false);
      return;
    }

    // 登录后静默清除同浏览器残留的访客实时观看状态（每会话仅一次）
    if (!clearedVisitorWatchingRef.current) {
      const visitorId = peekGuestVisitorId();
      if (visitorId && typeof fetch !== 'undefined') {
        clearedVisitorWatchingRef.current = true;
        fetch(
          `/api/guest/watching?visitorId=${encodeURIComponent(visitorId)}`,
          { method: 'DELETE' },
        ).catch(() => {
          // 清理失败静默忽略
        });
      }
    }

    if (isDismissedForSession(currentUser)) {
      setOpen(false);
      return;
    }

    const records = readGuestPlayRecords();
    const keywords = readGuestSearchHistory();
    const hasAny = Object.keys(records).length > 0 || keywords.length > 0;

    if (!hasAny) {
      setOpen(false);
      return;
    }

    setUsername(currentUser);
    setGuestRecords(records);
    setGuestKeywords(keywords);
    setError(null);
    setSuccessMsg(null);
    setOpen(true);
  }, [pathname]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) checkPendingGuestCache();
    });
    window.addEventListener(AUTH_STATE_CHANGED_EVENT, checkPendingGuestCache);
    return () => {
      active = false;
      window.removeEventListener(
        AUTH_STATE_CHANGED_EVENT,
        checkPendingGuestCache,
      );
    };
  }, [checkPendingGuestCache]);

  const handleDismiss = useCallback(() => {
    if (merging) return;
    if (username) {
      markDismissedForSession(username);
    }
    setOpen(false);
  }, [merging, username]);

  useScrollLock(Boolean(open && username));

  // Esc 关闭弹窗
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, handleDismiss]);

  const sortedPreviewRecords = useMemo(
    () =>
      Object.entries(guestRecords)
        .map(([key, record]) => ({ key, record }))
        .sort((a, b) => (b.record.save_time || 0) - (a.record.save_time || 0)),
    [guestRecords],
  );

  const recordCount = sortedPreviewRecords.length;
  const keywordCount = guestKeywords.length;

  const handleClearOnly = useCallback(() => {
    if (merging) return;
    clearGuestPlayRecords();
    clearGuestSearchHistory();
    setGuestRecords({});
    setGuestKeywords([]);
    setOpen(false);
  }, [merging]);

  const handleConfirmMerge = useCallback(async () => {
    if (merging) return;
    setMerging(true);
    setError(null);

    try {
      const payload: {
        playRecords?: Record<string, PlayRecord>;
        searchHistory?: string[];
      } = {};
      if (recordCount > 0) payload.playRecords = guestRecords;
      if (keywordCount > 0) payload.searchHistory = guestKeywords;

      const res = await fetch('/api/user/merge-guest-cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => ({}))) as MergeResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || `合并失败 (${res.status})`);
      }

      // 服务端确认成功后清理本地缓存
      clearGuestPlayRecords();
      clearGuestSearchHistory();

      if (data.playRecords?.records) {
        await syncAuthoritativePlayRecords(data.playRecords.records);
      }
      if (data.searchHistory?.history) {
        syncAuthoritativeSearchHistory(data.searchHistory.history);
      }

      const summaryParts: string[] = [];
      if (data.playRecords) {
        const { merged, skipped } = data.playRecords;
        summaryParts.push(
          skipped > 0
            ? `合并 ${merged} 条观看记录（跳过 ${skipped} 条较旧记录）`
            : `合并 ${merged} 条观看记录`,
        );
      }
      if (data.searchHistory) {
        summaryParts.push(`合并 ${data.searchHistory.merged} 条搜索历史`);
      }

      setSuccessMsg(
        summaryParts.length > 0
          ? `已${summaryParts.join('，')}，本地缓存已清理`
          : '合并完成，本地缓存已清理',
      );
      setTimeout(() => {
        setOpen(false);
        setGuestRecords({});
        setGuestKeywords([]);
      }, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : '合并失败，请稍后重试');
    } finally {
      setMerging(false);
    }
  }, [merging, recordCount, keywordCount, guestRecords, guestKeywords]);

  if (!open || !username) return null;

  const summaryItems: string[] = [];
  if (recordCount > 0) summaryItems.push(`${recordCount} 条观看记录`);
  if (keywordCount > 0) summaryItems.push(`${keywordCount} 条搜索历史`);

  return (
    <div
      className='fixed inset-0 z-[1010] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm animate-fade-in'
      onClick={handleDismiss}
      role='presentation'
    >
      <div
        className='relative w-full max-w-md rounded-2xl border border-[#2e3138]/80 bg-[#1c1d1f]/95 p-6 shadow-[0_24px_70px_rgba(0,0,0,0.55)] backdrop-blur-2xl'
        onClick={(e) => e.stopPropagation()}
        role='dialog'
        aria-modal='true'
        aria-label='合并本地缓存记录'
        data-testid='guest-cache-merge-modal'
      >
        <button
          type='button'
          onClick={handleDismiss}
          disabled={merging}
          aria-label='暂不处理'
          className='absolute right-4 top-4 rounded-md p-1 text-[#9aa0ab] transition-colors hover:bg-[#292c33]/70 hover:text-white disabled:opacity-40'
        >
          <X className='h-5 w-5' />
        </button>

        <div className='mb-4 flex items-center gap-3'>
          <div className='flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#00b84d]/15'>
            <CloudUpload className='h-5 w-5 text-[#00b84d]' />
          </div>
          <div>
            <h3 className='text-base font-semibold text-[#f5f7fc]'>
              发现本机缓存记录
            </h3>
            <p className='text-xs text-[#9aa0ab]'>
              账号{' '}
              <span className='font-medium text-[#f5f7fc]'>{username}</span>{' '}
              已登录
            </p>
          </div>
        </div>

        <p className='text-sm leading-relaxed text-[#d5d9e0]'>
          检测到当前浏览器存有{' '}
          <span className='font-semibold text-[#57e07a]'>
            {summaryItems.join('、')}
          </span>
          ，是否合并到当前账号？同名影片将保留最新观看进度，确认后自动清理本机缓存。
        </p>

        {/* 预览区 */}
        <div className='mt-4 space-y-3 rounded-xl border border-white/10 bg-black/25 p-3.5'>
          {recordCount > 0 && (
            <div>
              <div className='mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#9aa0ab]'>
                <History className='h-3.5 w-3.5 text-[#00b84d]' />
                观看记录（{recordCount}）
              </div>
              <ul className='space-y-1 text-xs text-[#d5d9e0]'>
                {sortedPreviewRecords
                  .slice(0, PREVIEW_RECORD_LIMIT)
                  .map(({ key, record }) => (
                    <li
                      key={key}
                      className='flex items-center justify-between gap-2'
                    >
                      <span className='truncate'>{record.title}</span>
                      <span className='shrink-0 text-[#8a909a]'>
                        {record.total_episodes > 1
                          ? `第 ${record.index} 集`
                          : record.total_time > 0
                            ? `${Math.min(100, Math.round((record.play_time / record.total_time) * 100))}%`
                            : '已看'}
                      </span>
                    </li>
                  ))}
                {recordCount > PREVIEW_RECORD_LIMIT && (
                  <li className='text-[#8a909a]'>等共 {recordCount} 条记录…</li>
                )}
              </ul>
            </div>
          )}

          {keywordCount > 0 && (
            <div>
              <div className='mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#9aa0ab]'>
                <Search className='h-3.5 w-3.5 text-[#00b84d]' />
                搜索历史（{keywordCount}）
              </div>
              <div className='flex flex-wrap gap-1.5'>
                {guestKeywords.slice(0, PREVIEW_KEYWORD_LIMIT).map((kw) => (
                  <span
                    key={kw}
                    className='max-w-[140px] truncate rounded-md bg-white/10 px-2 py-0.5 text-xs text-[#d5d9e0]'
                  >
                    {kw}
                  </span>
                ))}
                {keywordCount > PREVIEW_KEYWORD_LIMIT && (
                  <span className='px-1 py-0.5 text-xs text-[#8a909a]'>
                    +{keywordCount - PREVIEW_KEYWORD_LIMIT}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className='mt-3 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-400'>
            <AlertCircle className='h-4 w-4 shrink-0' />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className='mt-3 flex items-center gap-2 rounded-lg border border-[#00b84d]/30 bg-[#00b84d]/10 p-2.5 text-xs text-[#57e07a]'>
            <CheckCircle className='h-4 w-4 shrink-0' />
            <span>{successMsg}</span>
          </div>
        )}

        {/* 操作区 */}
        <div className='mt-5 flex flex-col gap-2'>
          <button
            type='button'
            disabled={merging || Boolean(successMsg)}
            onClick={() => void handleConfirmMerge()}
            className='inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#00b84d] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#009940] disabled:cursor-not-allowed disabled:opacity-50'
          >
            {merging ? (
              <>
                <Loader2 className='h-4 w-4 animate-spin' />
                合并中…
              </>
            ) : (
              <>
                <CloudUpload className='h-4 w-4' />
                合并并清理本地缓存
              </>
            )}
          </button>

          <div className='flex items-center gap-2'>
            <button
              type='button'
              disabled={merging || Boolean(successMsg)}
              onClick={handleClearOnly}
              className='inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#3a3d44] py-2 text-xs font-medium text-[#d5d9e0] transition-colors hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-40'
            >
              <Trash2 className='h-3.5 w-3.5' />
              不合并，直接清理
            </button>
            <button
              type='button'
              disabled={merging || Boolean(successMsg)}
              onClick={handleDismiss}
              className='flex-1 rounded-lg border border-transparent py-2 text-xs font-medium text-[#9aa0ab] transition-colors hover:bg-white/5 hover:text-[#f5f7fc] disabled:opacity-40'
            >
              暂不处理
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
