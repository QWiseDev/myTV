'use client';

import { CheckSquare, Loader2, Square, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import {
  clearAllPlayRecords,
  deletePlayRecord,
  parseStorageKey,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import {
  ensureGuestPlayRecordsStorageSync,
  readGuestPlayRecords,
} from '@/lib/guest-play-records';
import {
  type HistoryEntry,
  buildHistoryEntries,
  buildWatchingEntries,
  groupHistoryEntriesByRecency,
} from '@/lib/history-entries';
import { openLoginModal } from '@/lib/login-modal';
import type { Favorite, PlayRecord } from '@/lib/types';
import { processImageUrl } from '@/lib/utils';
import { useIsLoggedIn } from '@/hooks/useIsLoggedIn';

import PageLayout from '@/components/PageLayout';

type HistoryTab = 'history' | 'favorites';

/**
 * 观看历史页（爱奇艺式）：观看历史 / 在追 双 tab + 今天/更早时间轴分组
 * + 大横图卡片网格（底部进度条 + 角标），支持清空历史与批量删除。
 */
function HistoryPageClient() {
  const searchParams = useSearchParams();
  const isLoggedIn = useIsLoggedIn();
  const [activeTab, setActiveTab] = useState<HistoryTab>('history');
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [favoriteEntries, setFavoriteEntries] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [manageMode, setManageMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [initialTabResolved, setInitialTabResolved] = useState(false);

  const currentEntries =
    activeTab === 'history' ? historyEntries : favoriteEntries;

  const loadAll = useCallback(async () => {
    const authed = Boolean(getAuthInfoFromBrowserCookie()?.username);
    if (!authed) {
      ensureGuestPlayRecordsStorageSync();
      setHistoryEntries(buildHistoryEntries(readGuestPlayRecords()));
      setFavoriteEntries([]);
      setLoading(false);
      return;
    }

    if (typeof fetch === 'undefined') {
      setLoading(false);
      return;
    }

    try {
      const [playRes, favRes] = await Promise.all([
        fetch('/api/playrecords'),
        fetch('/api/favorites'),
      ]);
      const records = playRes.ok
        ? ((await playRes.json()) as Record<string, PlayRecord>)
        : {};
      const favoritesData = favRes.ok
        ? ((await favRes.json()) as Record<string, Favorite>)
        : {};
      setHistoryEntries(buildHistoryEntries(records));
      setFavoriteEntries(buildWatchingEntries(favoritesData));
    } catch {
      setHistoryEntries([]);
      setFavoriteEntries([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, isLoggedIn]);

  // 访客态监听本地播放记录跨 tab 或即时变动
  useEffect(() => {
    if (isLoggedIn) return undefined;
    return subscribeToDataUpdates<Record<string, PlayRecord>>(
      'playRecordsUpdated',
      (records) => {
        setHistoryEntries(buildHistoryEntries(records));
      },
    );
  }, [isLoggedIn]);

  // ?tab=favorites 预选在追 tab（下拉面板「查看更多」带参跳转）
  useEffect(() => {
    if (initialTabResolved) return;
    const tab = searchParams.get('tab');
    if (tab === 'favorites') setActiveTab('favorites');
    setInitialTabResolved(true);
  }, [searchParams, initialTabResolved]);

  const groups = useMemo(
    () => groupHistoryEntriesByRecency(currentEntries),
    [currentEntries],
  );

  const toggleSelected = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const exitManageMode = () => {
    setManageMode(false);
    setSelectedKeys(new Set());
  };

  const deleteSelected = async () => {
    if (selectedKeys.size === 0) return;
    setBusy(true);
    try {
      const authed = Boolean(getAuthInfoFromBrowserCookie()?.username);
      if (!authed) {
        for (const key of Array.from(selectedKeys)) {
          const parsed = parseStorageKey(key);
          if (parsed) {
            await deletePlayRecord(parsed.source, parsed.id);
          }
        }
        setHistoryEntries((prev) =>
          prev.filter((entry) => !selectedKeys.has(entry.key)),
        );
        exitManageMode();
        return;
      }

      await Promise.all(
        Array.from(selectedKeys).map(async (key) => {
          const response = await fetch(
            `/api/playrecords?key=${encodeURIComponent(key)}`,
            { method: 'DELETE' },
          );
          if (!response.ok) throw new Error(String(response.status));
        }),
      );
      if (activeTab === 'history') {
        setHistoryEntries((prev) =>
          prev.filter((entry) => !selectedKeys.has(entry.key)),
        );
      } else {
        setFavoriteEntries((prev) =>
          prev.filter((entry) => !selectedKeys.has(entry.key)),
        );
      }
      exitManageMode();
    } catch {
      // 删除失败：重新拉取对齐服务端状态
      await loadAll();
      exitManageMode();
    } finally {
      setBusy(false);
    }
  };

  const clearHistory = async () => {
    setBusy(true);
    try {
      const authed = Boolean(getAuthInfoFromBrowserCookie()?.username);
      if (!authed) {
        await clearAllPlayRecords();
        setHistoryEntries([]);
        setConfirmingClear(false);
        exitManageMode();
        return;
      }

      const response = await fetch('/api/playrecords', { method: 'DELETE' });
      if (!response.ok) throw new Error(String(response.status));
      setHistoryEntries([]);
      setConfirmingClear(false);
      exitManageMode();
    } catch {
      // 清空失败：重新拉取对齐服务端状态
      await loadAll();
      setConfirmingClear(false);
      exitManageMode();
    } finally {
      setBusy(false);
    }
  };

  const tabMeta: Array<{ id: HistoryTab; label: string }> = [
    { id: 'history', label: '观看历史' },
    { id: 'favorites', label: '在追' },
  ];

  return (
    <PageLayout activePath='/history' guest={!isLoggedIn}>
      <div className='mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8'>
        {/* 访客提示条 */}
        {!isLoggedIn && (
          <div className='mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#00b84d]/25 bg-[#00b84d]/[0.07] px-4 py-2.5 text-sm'>
            <span className='text-[#5c626c] dark:text-[#9aa0ab]'>
              当前观看历史保存在本机浏览器，登录后可合并同步到云端账号
            </span>
            <button
              type='button'
              onClick={openLoginModal}
              className='shrink-0 rounded-full bg-[#00b84d] px-4 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#009940]'
            >
              立即登录
            </button>
          </div>
        )}
        {/* 页头：爱奇艺式 tab 行 + 右侧操作 */}
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <div className='flex items-center gap-7'>
            {tabMeta.map((tab) => (
              <button
                key={tab.id}
                type='button'
                onClick={() => {
                  setActiveTab(tab.id);
                  exitManageMode();
                }}
                className={`relative pb-2 text-[17px] transition-colors ${
                  activeTab === tab.id
                    ? 'font-bold text-white dark:text-[#f5f7fc]'
                    : 'font-medium text-[#5c626c] hover:text-[#111214] dark:text-[#9aa0ab] dark:hover:text-white'
                }`}
              >
                {tab.label}
                {activeTab === tab.id && (
                  <span className='absolute bottom-0 left-0 h-[2.5px] w-8 rounded-full bg-[#00b84d]' />
                )}
              </button>
            ))}
          </div>

          <div className='flex items-center gap-2.5'>
            {activeTab === 'history' && historyEntries.length > 0 && (
              <button
                type='button'
                onClick={() => setConfirmingClear(true)}
                className='flex items-center gap-1.5 rounded-lg border border-[#e5e8ee] px-3 py-1.5 text-sm text-[#5c626c] transition-colors hover:bg-[#eef0f4] dark:border-[#3a3d44] dark:text-[#9aa0ab] dark:hover:bg-[#292c33]'
              >
                <Trash2 className='h-4 w-4' />
                清空历史
              </button>
            )}
            {currentEntries.length > 0 && (
              <button
                type='button'
                onClick={() => {
                  if (manageMode) {
                    exitManageMode();
                  } else {
                    setManageMode(true);
                  }
                }}
                className='flex items-center gap-1.5 rounded-lg border border-[#e5e8ee] px-3 py-1.5 text-sm text-[#5c626c] transition-colors hover:bg-[#eef0f4] dark:border-[#3a3d44] dark:text-[#9aa0ab] dark:hover:bg-[#292c33]'
              >
                {manageMode ? '退出管理' : '批量管理'}
              </button>
            )}
          </div>
        </div>

        {/* 批量管理操作条 */}
        {manageMode && (
          <div className='mt-4 flex items-center justify-between rounded-lg border border-[#e5e8ee] bg-[#eef0f4]/60 px-4 py-2.5 dark:border-[#3a3d44] dark:bg-[#292c33]/60'>
            <button
              type='button'
              onClick={() =>
                setSelectedKeys(
                  selectedKeys.size === currentEntries.length
                    ? new Set()
                    : new Set(currentEntries.map((entry) => entry.key)),
                )
              }
              className='text-sm text-[#5c626c] transition-colors hover:text-[#009940] dark:text-[#9aa0ab] dark:hover:text-[#00d157]'
            >
              {selectedKeys.size === currentEntries.length
                ? '取消全选'
                : '全选'}
            </button>
            <button
              type='button'
              disabled={selectedKeys.size === 0 || busy}
              onClick={deleteSelected}
              className='flex items-center gap-1.5 rounded-lg bg-red-500 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-40'
            >
              {busy && <Loader2 className='h-4 w-4 animate-spin' />}
              删除所选（{selectedKeys.size}）
            </button>
          </div>
        )}

        {/* 内容区：时间轴分组 + 卡片网格 */}
        <div className='mt-6'>
          {loading ? (
            <div className='flex items-center justify-center py-24 text-[#9aa0ab]'>
              <Loader2 className='mr-2 h-5 w-5 animate-spin' />
              加载中…
            </div>
          ) : !isLoggedIn && activeTab === 'favorites' ? (
            <div className='flex flex-col items-center gap-2 py-24 text-center'>
              <p className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
                登录后可查看与同步在追片单
              </p>
              <p className='text-xs text-[#9aa0ab] dark:text-[#6b7078]'>
                收藏喜欢的影视作品，更新集数自动提醒
              </p>
              <button
                type='button'
                onClick={openLoginModal}
                className='mt-3 rounded-lg bg-[#00b84d] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#009940]'
              >
                立即登录
              </button>
            </div>
          ) : currentEntries.length === 0 ? (
            <div className='flex flex-col items-center gap-2 py-24 text-center'>
              <p className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
                {activeTab === 'history' ? '暂无观看历史' : '还没有在追的内容'}
              </p>
              <p className='text-xs text-[#9aa0ab] dark:text-[#6b7078]'>
                {activeTab === 'history'
                  ? '观看的内容会自动出现在这里'
                  : '详情页点击收藏即可添加'}
              </p>
              <Link
                href='/'
                className='mt-3 rounded-lg bg-[#00b84d] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#009940]'
              >
                去首页看看
              </Link>
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.label} className='relative mb-10 last:mb-0'>
                {/* 左侧时间轴列：分组标签 + 圆点 + 贯穿竖线（爱奇艺式） */}
                <div className='absolute left-0 top-0 flex h-full flex-col items-center'>
                  <span className='text-sm font-medium text-[#5c626c] dark:text-[#9aa0ab]'>
                    {group.label}
                  </span>
                  <span className='mt-2 h-2.5 w-2.5 rounded-full border-2 border-[#00b84d]' />
                  <span className='mt-2 w-px flex-1 bg-[#e5e8ee] dark:bg-[#3a3d44]' />
                </div>
                <div className='pl-16'>
                  <div className='grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'>
                    {group.entries.map((entry) => (
                      <HistoryCard
                        key={entry.key}
                        entry={entry}
                        manageMode={manageMode}
                        selected={selectedKeys.has(entry.key)}
                        onToggle={() => toggleSelected(entry.key)}
                      />
                    ))}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* 清空历史确认弹层 */}
        {confirmingClear && (
          <div className='fixed inset-0 z-[600] flex items-center justify-center bg-black/50 px-4'>
            <div className='w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl dark:bg-[#1c1d21]'>
              <h3 className='text-base font-semibold text-[#111214] dark:text-white'>
                清空观看历史
              </h3>
              <p className='mt-2 text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
                将删除全部观看记录，收藏不受影响。此操作不可恢复。
              </p>
              <div className='mt-5 flex justify-end gap-2.5'>
                <button
                  type='button'
                  onClick={() => setConfirmingClear(false)}
                  className='rounded-lg border border-[#e5e8ee] px-4 py-2 text-sm text-[#5c626c] transition-colors hover:bg-[#eef0f4] dark:border-[#3a3d44] dark:text-[#9aa0ab] dark:hover:bg-[#292c33]'
                >
                  取消
                </button>
                <button
                  type='button'
                  disabled={busy}
                  onClick={clearHistory}
                  className='flex items-center gap-1.5 rounded-lg bg-red-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-600 disabled:opacity-40'
                >
                  {busy && <Loader2 className='h-4 w-4 animate-spin' />}
                  确认清空
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </PageLayout>
  );
}

/** 爱奇艺式历史卡片：大横图（进度条+角标）+ 下方标题与观看百分比 */
function HistoryCard({
  entry,
  manageMode,
  selected,
  onToggle,
}: {
  entry: HistoryEntry;
  manageMode: boolean;
  selected: boolean;
  onToggle: () => void;
}) {
  const image = (
    <div className='relative aspect-[16/9] w-full overflow-hidden rounded-lg bg-[#eef0f4] dark:bg-[#292c33]'>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={processImageUrl(entry.poster)}
        alt={entry.title}
        referrerPolicy='no-referrer'
        className='h-full w-full object-cover'
        loading='lazy'
      />
      {entry.progress > 0 && (
        <div className='absolute inset-x-0 bottom-0 h-[3px] bg-white/20'>
          <div
            className='h-full bg-[#00b84d]'
            style={{ width: `${Math.min(entry.progress, 100)}%` }}
          />
        </div>
      )}
      {entry.badge && (
        <span className='absolute bottom-1.5 right-2 text-xs font-medium text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]'>
          {entry.badge}
        </span>
      )}
    </div>
  );

  if (manageMode) {
    return (
      <button
        type='button'
        onClick={onToggle}
        aria-pressed={selected}
        className='group text-left'
      >
        <div className='relative'>
          {image}
          {/* 多选角标 */}
          <span className='absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border-2 bg-black/30 backdrop-blur transition-colors'>
            {selected ? (
              <CheckSquare className='h-4 w-4 text-[#00b84d]' />
            ) : (
              <Square className='h-4 w-4 text-white/70' />
            )}
          </span>
        </div>
        <p className='mt-2 truncate text-[15px] font-medium text-[#111214] dark:text-[#f5f7fc]'>
          {entry.title}
        </p>
        <p className='mt-1 truncate text-xs text-[#5c626c] dark:text-[#9aa0ab]'>
          {entry.watchLabel}
        </p>
      </button>
    );
  }

  return (
    <Link href={entry.href} className='group block'>
      {image}
      <p className='mt-2 truncate text-[15px] font-medium text-[#111214] transition-colors group-hover:text-[#009940] dark:text-[#f5f7fc] dark:group-hover:text-[#00d157]'>
        {entry.title}
      </p>
      <p className='mt-1 truncate text-xs text-[#5c626c] dark:text-[#9aa0ab]'>
        {entry.watchLabel}
      </p>
    </Link>
  );
}

export default function HistoryPage() {
  return (
    <Suspense
      fallback={
        <PageLayout activePath='/history'>
          <div className='flex items-center justify-center py-24 text-[#9aa0ab]'>
            <Loader2 className='mr-2 h-5 w-5 animate-spin' />
            加载中…
          </div>
        </PageLayout>
      }
    >
      <HistoryPageClient />
    </Suspense>
  );
}
