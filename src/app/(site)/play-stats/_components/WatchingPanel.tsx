'use client';

import { Activity, MessageSquare, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { openDirectMessageModal } from '@/lib/direct-messages';
import { useBrowserAuthInfo } from '@/hooks/useAuthState';

interface WatchingHeartbeat {
  entryId?: string;
  isGuest?: boolean;
  username: string;
  visitorTag?: string;
  ip: string;
  ua?: string;
  title: string;
  sourceName: string;
  index: number;
  totalEpisodes: number;
  playTime: number;
  totalTime: number;
  remarks?: string;
  saveTime: number;
}

type AudienceFilter = 'all' | 'users' | 'guests';

const REFRESH_INTERVAL_MS = 5000;

/** 心跳距今秒数 → 在线状态：30s 内活跃，2 分钟内刚停止，其余视为已离开 */
function getPresenceLevel(
  saveTime: number,
  now: number,
): 'active' | 'idle' | 'away' {
  const age = (now - saveTime) / 1000;
  if (age <= 30) return 'active';
  if (age <= 120) return 'idle';
  return 'away';
}

const PRESENCE_DOT_CLASS: Record<string, string> = {
  active: 'bg-[#00b84d] animate-pulse',
  idle: 'bg-[#ffd98c]',
  away: 'bg-gray-400 dark:bg-gray-500',
};

const PRESENCE_LABEL: Record<string, string> = {
  active: '在线观看',
  idle: '刚停止',
  away: '已离开',
};

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatAgo(saveTime: number, now: number): string {
  const age = Math.max(0, Math.floor((now - saveTime) / 1000));
  if (age < 60) return `${age} 秒前`;
  if (age < 3600) return `${Math.floor(age / 60)} 分钟前`;
  return `${Math.floor(age / 3600)} 小时前`;
}

const WatchingPanel = () => {
  const authInfo = useBrowserAuthInfo();
  const [watching, setWatching] = useState<WatchingHeartbeat[]>([]);
  const [audienceFilter, setAudienceFilter] = useState<AudienceFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const requestInFlight = useRef(false);

  const requestWatching = useCallback(async () => {
    const response = await fetch('/api/admin/watching', {
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      watching?: WatchingHeartbeat[];
    };
    return payload.watching ?? [];
  }, []);

  const fetchWatching = useCallback(async () => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    try {
      const list = await requestWatching();
      setWatching(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    } finally {
      requestInFlight.current = false;
      setLoading(false);
      setNow(Date.now());
    }
  }, [requestWatching]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (requestInFlight.current) return;
      requestInFlight.current = true;
      try {
        const list = await requestWatching();
        if (cancelled) return;
        setWatching(list);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '加载失败');
      } finally {
        requestInFlight.current = false;
        if (!cancelled) {
          setLoading(false);
          setNow(Date.now());
        }
      }
    };
    void load();
    // 页面可见时每 5 秒轮询；隐藏时暂停，切回立即刷新
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void load();
      }
    }, REFRESH_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [requestWatching]);

  // 仅在有观看记录且页面可见时每秒推进「x 秒前」与在线点状态
  useEffect(() => {
    if (watching.length === 0) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNow(Date.now());
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [watching.length]);

  const guestCount = watching.filter((item) => item.isGuest).length;
  const userCount = watching.length - guestCount;
  const filteredWatching = watching.filter((item) => {
    if (audienceFilter === 'users') return !item.isGuest;
    if (audienceFilter === 'guests') return Boolean(item.isGuest);
    return true;
  });

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-sm text-gray-600 dark:text-gray-400'>
          展示最近 24 小时内的登录与访客观看上报（按时间倒序）；30
          秒内有进度上报视为在线。
        </p>
        <div className='flex items-center gap-2'>
          {watching.length > 0 && (
            <div className='inline-flex items-center rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs dark:border-gray-700 dark:bg-gray-800/60'>
              {(
                [
                  { id: 'all', label: `全部 (${watching.length})` },
                  { id: 'users', label: `登录 (${userCount})` },
                  { id: 'guests', label: `访客 (${guestCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type='button'
                  onClick={() => setAudienceFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    audienceFilter === tab.id
                      ? 'bg-[#00b84d] text-white'
                      : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
          <button
            type='button'
            onClick={() => void fetchWatching()}
            className='inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-[#e6f9ef] hover:text-[#009940] dark:text-gray-400 dark:hover:bg-[#172e25] dark:hover:text-[#00d157]'
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            刷新
          </button>
        </div>
      </div>

      {error && (
        <p className='rounded-lg bg-[#fa5555]/10 px-3 py-2 text-sm text-[#fa5555]'>
          加载失败：{error}
        </p>
      )}

      {!error && !loading && filteredWatching.length === 0 && (
        <p className='rounded-lg border border-dashed border-gray-200 px-4 py-6 text-center text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400'>
          {watching.length === 0
            ? '当前没有正在观看的用户'
            : audienceFilter === 'guests'
              ? '当前没有访客观看记录'
              : '当前没有登录用户观看记录'}
        </p>
      )}

      {filteredWatching.length > 0 && (
        <div className='overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700'>
          <table className='w-full min-w-[720px] text-left text-sm'>
            <thead>
              <tr className='border-b border-gray-200 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400'>
                <th className='px-3 py-2.5 font-medium'>状态</th>
                <th className='px-3 py-2.5 font-medium'>用户</th>
                <th className='px-3 py-2.5 font-medium'>IP</th>
                <th className='px-3 py-2.5 font-medium'>正在观看</th>
                <th className='px-3 py-2.5 font-medium'>集数</th>
                <th className='px-3 py-2.5 font-medium'>进度</th>
                <th className='px-3 py-2.5 font-medium'>心跳</th>
              </tr>
            </thead>
            <tbody>
              {filteredWatching.map((item) => {
                const presence = getPresenceLevel(item.saveTime, now);
                const percent =
                  item.totalTime > 0
                    ? Math.min(
                        100,
                        Math.round((item.playTime / item.totalTime) * 100),
                      )
                    : 0;
                return (
                  <tr
                    key={
                      item.entryId ||
                      `${item.isGuest ? 'guest' : 'user'}:${item.username}:${item.ip}`
                    }
                    className='border-b border-gray-100 last:border-0 dark:border-gray-800'
                  >
                    <td className='px-3 py-2.5'>
                      <span className='inline-flex items-center gap-1.5'>
                        <span
                          className={`h-2 w-2 rounded-full ${PRESENCE_DOT_CLASS[presence]}`}
                        />
                        <span className='text-xs text-gray-600 dark:text-gray-400'>
                          {PRESENCE_LABEL[presence]}
                        </span>
                      </span>
                    </td>
                    <td className='px-3 py-2.5 font-medium text-gray-900 dark:text-gray-100'>
                      {item.isGuest ? (
                        <span className='inline-flex items-center gap-1.5'>
                          <span className='rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300'>
                            访客
                          </span>
                          {item.visitorTag && (
                            <span className='font-mono text-xs font-normal text-gray-400 dark:text-gray-500'>
                              #{item.visitorTag}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className='inline-flex items-center gap-2'>
                          <span>{item.username}</span>
                          {item.username !== authInfo?.username && (
                            <button
                              type='button'
                              onClick={() =>
                                openDirectMessageModal(item.username)
                              }
                              aria-label={`给 ${item.username} 发送私信`}
                              className='inline-flex items-center gap-1 rounded-md border border-[#00b84d]/30 bg-[#00b84d]/10 px-1.5 py-0.5 text-[11px] font-medium text-[#009940] transition-colors hover:bg-[#00b84d]/20 dark:text-[#57e07a]'
                            >
                              <MessageSquare size={12} />
                              私信
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                    <td className='px-3 py-2.5 font-mono text-xs text-gray-600 dark:text-gray-400'>
                      {item.ip || '—'}
                    </td>
                    <td className='px-3 py-2.5'>
                      <div className='font-medium text-gray-900 dark:text-gray-100'>
                        {item.title}
                      </div>
                      <div className='text-xs text-gray-500 dark:text-gray-400'>
                        {item.sourceName}
                      </div>
                    </td>
                    <td className='px-3 py-2.5 text-gray-700 dark:text-gray-300'>
                      第 {item.index} 集
                      {item.totalEpisodes > 0 && (
                        <span className='text-gray-500 dark:text-gray-400'>
                          {' '}
                          / 共 {item.totalEpisodes}
                        </span>
                      )}
                      {item.remarks && (
                        <div className='text-xs text-gray-500 dark:text-gray-400'>
                          {item.remarks}
                        </div>
                      )}
                    </td>
                    <td className='px-3 py-2.5'>
                      <div className='flex items-center gap-2'>
                        <div className='h-1.5 w-16 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700'>
                          <div
                            className='h-full rounded-full bg-[#00b84d]'
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                        <span className='text-xs text-gray-600 dark:text-gray-400'>
                          {formatClock(item.playTime)} /{' '}
                          {formatClock(item.totalTime)}（{percent}%）
                        </span>
                      </div>
                    </td>
                    <td className='px-3 py-2.5 text-xs text-gray-500 dark:text-gray-400'>
                      {formatAgo(item.saveTime, now)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {watching.length > 0 && (
        <p className='flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400'>
          <Activity size={12} />每 5 秒自动刷新，共 {watching.length} 人（登录{' '}
          {userCount} · 访客 {guestCount}）
        </p>
      )}
    </div>
  );
};

export default WatchingPanel;
