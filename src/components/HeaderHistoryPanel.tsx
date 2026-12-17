'use client';

import { Heart, History } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import {
  type Favorite,
  getAllFavorites,
  getAllPlayRecords,
  type PlayRecord,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import {
  ensureGuestPlayRecordsStorageSync,
  readGuestPlayRecords,
} from '@/lib/guest-play-records';
import {
  buildHistoryEntries,
  buildWatchingEntries,
  groupHistoryEntriesByRecency,
  type HistoryEntry,
} from '@/lib/history-entries';
import { LIVE_BADGE_LABEL } from '@/lib/live-play-record';
import { openLoginModal } from '@/lib/login-modal';
import { processImageUrl } from '@/lib/utils';

const PANEL_LIST_LIMIT = 8;
const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 180;

type PanelTab = 'history' | 'favorites';

/**
 * 爱奇艺式右上角「历史」入口：时钟图标 + hover 下拉面板。
 * 「历史」tab 为继续观看列表（登录态读云端，访客态读浏览器本地缓存），
 * 「在追」tab 为收藏列表（访客态引导登录）；点击图标/查看更多进 /history 页。
 */
export default function HeaderHistoryPanel({
  guest = false,
  variant = 'light',
  showLabel = false,
}: {
  guest?: boolean;
  /** dark：深色顶栏（剧场模式）浅色字；hero：首页渐变态（浅色深字/深色白字自适应） */
  variant?: 'light' | 'dark' | 'hero';
  /** 竖排文字标签（爱奇艺播放页式：图标上、文字下） */
  showLabel?: boolean;
} = {}) {
  const [activeTab, setActiveTab] = useState<PanelTab>('history');
  const [open, setOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [favoriteEntries, setFavoriteEntries] = useState<HistoryEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const loadKey = `${open}:${guest}`;
  const [prevLoadKey, setPrevLoadKey] = useState(loadKey);
  if (prevLoadKey !== loadKey) {
    setPrevLoadKey(loadKey);
    if (open && !guest) {
      setLoaded(false);
    }
  }
  /** 面板 fixed 定位的 top（对齐触发按钮下缘），打开时计算 */
  const [panelTop, setPanelTop] = useState<number | null>(null);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLAnchorElement | null>(null);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const handleMouseEnter = useCallback(() => {
    clearTimers();
    openTimerRef.current = setTimeout(() => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) setPanelTop(rect.bottom + 8);
      setOpen(true);
    }, OPEN_DELAY_MS);
  }, [clearTimers]);

  const handleMouseLeave = useCallback(() => {
    clearTimers();
    closeTimerRef.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  }, [clearTimers]);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  // 面板打开时加载继续观看与收藏：访客读本地缓存并订阅更新，登录态并行拉取云端
  useEffect(() => {
    if (!open) return;

    let isActive = true;

    if (guest) {
      ensureGuestPlayRecordsStorageSync();
      const applyGuestRecords = (records: Record<string, PlayRecord>) => {
        if (!isActive) return;
        setHistoryEntries(
          buildHistoryEntries(records).slice(0, PANEL_LIST_LIMIT),
        );
      };
      Promise.resolve().then(() => {
        if (!isActive) return;
        applyGuestRecords(readGuestPlayRecords());
        setFavoriteEntries([]);
        setLoaded(true);
      });

      const unsubscribe = subscribeToDataUpdates<Record<string, PlayRecord>>(
        'playRecordsUpdated',
        applyGuestRecords,
      );
      return () => {
        isActive = false;
        unsubscribe();
      };
    }

    const loadHistory = async () => {
      try {
        const records = await getAllPlayRecords();
        if (!isActive) return;
        setHistoryEntries(
          buildHistoryEntries(records).slice(0, PANEL_LIST_LIMIT),
        );
      } catch {
        // 拉取失败：面板展示空态
      }
    };

    const loadFavorites = async () => {
      try {
        const favoritesData = await getAllFavorites();
        if (!isActive) return;
        setFavoriteEntries(
          buildWatchingEntries(favoritesData).slice(0, PANEL_LIST_LIMIT),
        );
      } catch {
        // 拉取失败：面板展示空态
      }
    };

    Promise.all([loadHistory(), loadFavorites()]).then(() => {
      if (isActive) setLoaded(true);
    });

    // 登录态同步响应外部观看记录与收藏变更，避免面板打开期间数据陈旧
    const unsubscribePlayRecords = subscribeToDataUpdates<
      Record<string, PlayRecord>
    >('playRecordsUpdated', (records) => {
      if (!isActive || !records || typeof records !== 'object') return;
      setHistoryEntries(
        buildHistoryEntries(records).slice(0, PANEL_LIST_LIMIT),
      );
    });
    const unsubscribeFavorites = subscribeToDataUpdates<
      Record<string, Favorite>
    >('favoritesUpdated', (favoritesData) => {
      if (!isActive || !favoritesData || typeof favoritesData !== 'object') {
        return;
      }
      setFavoriteEntries(
        buildWatchingEntries(favoritesData).slice(0, PANEL_LIST_LIMIT),
      );
    });

    return () => {
      isActive = false;
      unsubscribePlayRecords();
      unsubscribeFavorites();
    };
  }, [open, guest]);

  const tabMeta: Array<{ id: PanelTab; label: string }> = [
    { id: 'history', label: '历史' },
    { id: 'favorites', label: '在追' },
  ];
  const currentEntries =
    activeTab === 'history' ? historyEntries : favoriteEntries;

  return (
    <div
      className='relative'
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <Link
        ref={triggerRef}
        href='/history'
        prefetch={false}
        title='历史 / 在追'
        aria-label='历史与在追'
        aria-expanded={open}
        className={
          variant === 'dark'
            ? 'flex flex-col items-center justify-center rounded px-2 py-1 text-white/70 transition-colors hover:text-white'
            : variant === 'hero'
              ? 'flex h-8 w-8 items-center justify-center rounded text-[#5c626c] transition-colors hover:text-[#009940] dark:text-white/75 dark:hover:text-white'
              : 'flex h-8 w-8 items-center justify-center rounded text-[#5c626c] transition-colors hover:text-[#009940] dark:text-[#9aa0ab] dark:hover:text-[#00d157]'
        }
      >
        {/* 爱奇艺右上角「历史」时钟图标（剧场模式带竖排文字标签） */}
        <History className='h-[18px] w-[18px]' />
        {showLabel && <span className='text-[10px] leading-none'>历史</span>}
      </Link>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid='header-history-panel'
            // Portal 到 body：fixed 贴视口右缘（爱奇艺式），top 对齐按钮下缘；
            // 与按钮分属不同 DOM 树，鼠标事件需两侧都挂载才能跨缝隙保持面板
            onMouseEnter={clearTimers}
            onMouseLeave={handleMouseLeave}
            style={panelTop !== null ? { top: panelTop } : undefined}
            className='fixed right-0 z-[600] w-[400px] max-w-[calc(100vw-16px)] overflow-hidden rounded-l-xl border border-white/10 border-r-0 bg-[#1c1d21]/[0.97] shadow-2xl shadow-black/40 backdrop-blur-xl'
          >
            {/* Tab 行：爱奇艺式绿色下划线 */}
            <div className='flex items-center gap-6 border-b border-white/10 px-5 pb-0 pt-3'>
              {tabMeta.map((tab) => (
                <button
                  key={tab.id}
                  type='button'
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative pb-2.5 text-sm transition-colors ${
                    activeTab === tab.id
                      ? 'font-semibold text-white'
                      : 'text-white/55 hover:text-white/85'
                  }`}
                >
                  {tab.label}
                  {activeTab === tab.id && (
                    <span className='absolute bottom-0 left-0 h-[2px] w-6 rounded-full bg-[#00b84d]' />
                  )}
                </button>
              ))}
            </div>

            {/* 访客轻提示：告知本地存储并引导登录同步 */}
            {guest && activeTab === 'history' && (
              <div className='flex items-center justify-between gap-2 border-b border-white/10 bg-[#00b84d]/[0.08] px-5 py-2 text-xs text-white/70'>
                <span>记录暂存于本机，登录后可云端同步</span>
                <button
                  type='button'
                  onClick={() => {
                    setOpen(false);
                    openLoginModal();
                  }}
                  className='shrink-0 font-medium text-[#57e07a] hover:underline'
                >
                  立即登录
                </button>
              </div>
            )}

            {/* 列表：爱奇艺式大横图行——图片底部进度条 + 右侧标题/观看百分比 */}
            <div className='max-h-[460px] overflow-y-auto py-2'>
              {guest && activeTab === 'favorites' ? (
                <div className='flex flex-col items-center gap-2 px-6 py-12 text-center'>
                  <Heart className='h-10 w-10 text-white/20' />
                  <p className='text-sm text-white/70'>登录后可收藏追剧</p>
                  <p className='text-xs text-white/40'>
                    跨设备同步您的在追片单与观看进度
                  </p>
                  <button
                    type='button'
                    onClick={() => {
                      setOpen(false);
                      openLoginModal();
                    }}
                    className='mt-2 rounded-full bg-[#00b84d] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#009940]'
                  >
                    立即登录
                  </button>
                </div>
              ) : currentEntries.length === 0 ? (
                <div className='flex flex-col items-center gap-2 px-6 py-12 text-center'>
                  {activeTab === 'history' ? (
                    <History className='h-10 w-10 text-white/20' />
                  ) : (
                    <Heart className='h-10 w-10 text-white/20' />
                  )}
                  <p className='text-sm text-white/60'>
                    {loaded
                      ? activeTab === 'history'
                        ? '暂无观看历史'
                        : '还没有在追的内容'
                      : '加载中…'}
                  </p>
                  <p className='text-xs text-white/35'>
                    {activeTab === 'history'
                      ? '观看的内容会自动出现在这里'
                      : '详情页点击收藏即可添加'}
                  </p>
                </div>
              ) : activeTab === 'history' ? (
                /* 历史 tab：今天 / 更早 两个时间分组 */
                groupHistoryEntriesByRecency(currentEntries).map((group) => (
                  <div key={group.label}>
                    <p className='px-5 pb-1 pt-2.5 text-xs text-white/45'>
                      {group.label}
                    </p>
                    {group.entries.map((entry) => (
                      <HistoryRow
                        key={entry.key}
                        entry={entry}
                        onNavigate={() => setOpen(false)}
                      />
                    ))}
                  </div>
                ))
              ) : (
                currentEntries.map((entry) => (
                  <HistoryRow
                    key={entry.key}
                    entry={entry}
                    onNavigate={() => setOpen(false)}
                  />
                ))
              )}
            </div>

            {/* 底部查看更多：进 /history 页（访客「在追」tab 不显示） */}
            {(!guest || activeTab === 'history') && (
              <Link
                href={
                  activeTab === 'history'
                    ? '/history'
                    : '/history?tab=favorites'
                }
                prefetch={false}
                className='block border-t border-white/10 px-5 py-3 text-center text-xs text-white/55 transition-colors hover:bg-white/[0.04] hover:text-white/85'
                onClick={() => setOpen(false)}
              >
                查看更多
              </Link>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** 爱奇艺式历史列表行：大横图（角标+底部进度条）+ 右侧标题与观看百分比 */
function HistoryRow({
  entry,
  onNavigate,
}: {
  entry: HistoryEntry;
  onNavigate: () => void;
}) {
  return (
    <Link
      href={entry.href}
      prefetch={false}
      className='flex items-center gap-3.5 px-5 py-2.5 transition-colors hover:bg-white/[0.06]'
      onClick={onNavigate}
    >
      <div
        className={`relative w-[152px] shrink-0 overflow-hidden rounded-md ${
          entry.isLive ? 'bg-[#121316]' : ''
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={processImageUrl(entry.poster)}
          alt=''
          referrerPolicy='no-referrer'
          className={
            entry.isLive
              ? 'h-[86px] w-[152px] rounded-md object-contain p-2'
              : 'h-[86px] w-[152px] rounded-md object-cover'
          }
          loading='lazy'
        />
        {entry.isLive && (
          <span className='absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-rose-500/90 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white shadow-sm ring-1 ring-white/20'>
            <span className='h-1.5 w-1.5 rounded-full bg-white' />
            {LIVE_BADGE_LABEL}
          </span>
        )}
        {/* 图片底部进度条（爱奇艺式贴图下边缘） */}
        {entry.progress > 0 && (
          <div className='absolute inset-x-0 bottom-0 h-[3px] overflow-hidden rounded-b-md bg-white/20'>
            <div
              className='h-full bg-[#00b84d]'
              style={{ width: `${Math.min(entry.progress, 100)}%` }}
            />
          </div>
        )}
        {/* 图右下角角标：集数 / 剩余时长 */}
        {entry.badge && (
          <span className='absolute bottom-1 right-1.5 text-xs font-medium text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]'>
            {entry.badge}
          </span>
        )}
      </div>
      <div className='min-w-0 flex-1'>
        <p className='truncate text-[15px] font-medium text-white'>
          {entry.title}
        </p>
        <p className='mt-1.5 truncate text-xs text-white/50'>
          {entry.watchLabel}
        </p>
      </div>
    </Link>
  );
}
