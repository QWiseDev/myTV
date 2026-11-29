'use client';

import { Heart, History } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import {
  type HistoryEntry,
  buildHistoryEntries,
  buildWatchingEntries,
  groupHistoryEntriesByRecency,
} from '@/lib/history-entries';
import type { Favorite, PlayRecord } from '@/lib/types';
import { processImageUrl } from '@/lib/utils';

const HISTORY_RECORD_LIMIT = 30;
const PANEL_LIST_LIMIT = 8;
const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 180;

type PanelTab = 'history' | 'favorites';

/**
 * 爱奇艺式右上角「历史」入口：时钟图标 + hover 下拉面板。
 * 「历史」tab 为继续观看列表，「在追」tab 为收藏列表；点击图标/查看更多进 /history 页。
 * 访客模式（guest）：图标仅作登录引导，点击触发 onGuestTrigger 弹提示，不挂载 hover 面板。
 */
export default function HeaderHistoryPanel({
  guest = false,
  onGuestTrigger,
}: {
  guest?: boolean;
  onGuestTrigger?: () => void;
} = {}) {
  const [activeTab, setActiveTab] = useState<PanelTab>('history');
  const [open, setOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [favoriteEntries, setFavoriteEntries] = useState<HistoryEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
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

  // 面板打开时拉取继续观看与收藏（并行），关闭后重开重新拉取保持新鲜
  useEffect(() => {
    if (typeof fetch === 'undefined' || !open) return;

    let isActive = true;
    const loadHistory = async () => {
      try {
        const response = await fetch(
          `/api/playrecords?limit=${HISTORY_RECORD_LIMIT}`,
        );
        if (!response.ok || !isActive) return;
        const records = (await response.json()) as Record<string, PlayRecord>;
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
        const response = await fetch('/api/favorites');
        if (!response.ok || !isActive) return;
        const favoritesData = (await response.json()) as Record<
          string,
          Favorite
        >;
        if (!isActive) return;
        setFavoriteEntries(
          buildWatchingEntries(favoritesData).slice(0, PANEL_LIST_LIMIT),
        );
      } catch {
        // 拉取失败：面板展示空态
      }
    };

    setLoaded(false);
    Promise.all([loadHistory(), loadFavorites()]).then(() => {
      if (isActive) setLoaded(true);
    });

    return () => {
      isActive = false;
    };
  }, [open]);

  const tabMeta: Array<{ id: PanelTab; label: string }> = [
    { id: 'history', label: '历史' },
    { id: 'favorites', label: '在追' },
  ];
  const currentEntries =
    activeTab === 'history' ? historyEntries : favoriteEntries;

  return (
    <div
      className='relative'
      {...(guest
        ? {}
        : { onMouseEnter: handleMouseEnter, onMouseLeave: handleMouseLeave })}
    >
      {guest ? (
        <button
          type='button'
          onClick={() => onGuestTrigger?.()}
          title='历史 / 在追'
          aria-label='历史与在追'
          className='flex h-8 w-8 cursor-pointer items-center justify-center rounded text-[#5c626c] transition-colors hover:text-[#009940] dark:text-[#9aa0ab] dark:hover:text-[#00d157]'
        >
          {/* 爱奇艺右上角「历史」时钟图标（访客：点击弹登录引导） */}
          <History className='h-[18px] w-[18px]' />
        </button>
      ) : (
        <Link
          ref={triggerRef}
          href='/history'
          title='历史 / 在追'
          aria-label='历史与在追'
          aria-expanded={open}
          className='flex h-8 w-8 items-center justify-center rounded text-[#5c626c] transition-colors hover:text-[#009940] dark:text-[#9aa0ab] dark:hover:text-[#00d157]'
        >
          {/* 爱奇艺右上角「历史」时钟图标 */}
          <History className='h-[18px] w-[18px]' />
        </Link>
      )}

      {open &&
        !guest &&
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

            {/* 列表：爱奇艺式大横图行——图片底部进度条 + 右侧标题/观看百分比 */}
            <div className='max-h-[460px] overflow-y-auto py-2'>
              {currentEntries.length === 0 ? (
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

            {/* 底部查看更多：进 /history 页（在追 tab 带预选参数） */}
            <Link
              href={
                activeTab === 'history' ? '/history' : '/history?tab=favorites'
              }
              className='block border-t border-white/10 px-5 py-3 text-center text-xs text-white/55 transition-colors hover:bg-white/[0.04] hover:text-white/85'
              onClick={() => setOpen(false)}
            >
              查看更多
            </Link>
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
      className='flex items-center gap-3.5 px-5 py-2.5 transition-colors hover:bg-white/[0.06]'
      onClick={onNavigate}
    >
      <div className='relative w-[152px] shrink-0'>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={processImageUrl(entry.poster)}
          alt=''
          referrerPolicy='no-referrer'
          className='h-[86px] w-[152px] rounded-md object-cover'
          loading='lazy'
        />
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
