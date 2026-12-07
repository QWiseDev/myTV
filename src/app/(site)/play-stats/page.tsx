'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { openLoginModal } from '@/lib/login-modal';
import { PlayRecord, UserPlayStat } from '@/lib/types';
import {
  checkWatchingUpdates,
  forceClearWatchingUpdatesCache,
  getDetailedWatchingUpdates,
  type WatchingUpdate,
} from '@/lib/watching-updates';
import { useBackToTopController } from '@/hooks/useBackToTopController';

import { PlayStatsResult } from '@/app/api/admin/play-stats/route';

const SectionSkeleton = () => (
  <div className='rounded-xl border border-dashed border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-800/40 p-6 text-center text-sm text-gray-500 dark:text-gray-400'>
    <div className='animate-pulse'>模块加载中...</div>
  </div>
);

const AdminStatsPanel = dynamic(() => import('./_components/AdminStatsPanel'), {
  loading: () => <SectionSkeleton />,
  ssr: false,
});

const PersonalStatsPanel = dynamic(
  () => import('./_components/PersonalStatsPanel'),
  {
    loading: () => <SectionSkeleton />,
    ssr: false,
  },
);

const subscribeNoop = () => () => undefined;
let cachedAuthCookie = '';
let cachedAuthInfo: { username?: string; role?: string } | null = null;
const getAuthSnapshot = () => {
  const raw = typeof document !== 'undefined' ? document.cookie : '';
  if (raw !== cachedAuthCookie) {
    cachedAuthCookie = raw;
    const auth = getAuthInfoFromBrowserCookie();
    cachedAuthInfo = auth && auth.username ? auth : null;
  }
  return cachedAuthInfo;
};
const getAuthServerSnapshot = () => null;

const PlayStatsPage = () => {
  const router = useRouter();
  const [statsData, setStatsData] = useState<PlayStatsResult | null>(null);

  const [userStats, setUserStats] = useState<
    (UserPlayStat & { registrationDays: number }) | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedUsers, setExpandedUsers] = useState<Set<string>>(new Set());
  const authInfo = useSyncExternalStore(
    subscribeNoop,
    getAuthSnapshot,
    getAuthServerSnapshot,
  );
  const isAdmin = authInfo?.role === 'admin' || authInfo?.role === 'owner';
  const [showBackToTop, setShowBackToTop] = useState(false);
  const { scrollToTop } = useBackToTopController({ setShowBackToTop });
  const [watchingUpdates, setWatchingUpdates] = useState<WatchingUpdate | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState<'admin' | 'personal'>('admin');
  const personalView = !isAdmin || activeTab === 'personal';
  const [revision, setRevision] = useState(0);
  const forceWatchingRefresh = useRef(false);
  const handleRefreshClick = () => {
    forceWatchingRefresh.current = personalView;
    setRevision((value) => value + 1);
  };

  useEffect(() => {
    if (!authInfo) return;
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(
          personalView ? '/api/user/my-stats' : '/api/admin/play-stats',
          { signal, cache: 'no-store' },
        );
        if (signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          if (personalView) setUserStats(null);
          else setStatsData(null);
        }
        if (response.status === 401) {
          openLoginModal();
          throw new Error('请重新登录后刷新统计');
        }
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error || `HTTP ${response.status}`);
        if (!signal.aborted) {
          if (personalView) setUserStats(data);
          else setStatsData(data);
        }
      } catch (err) {
        if (!signal.aborted)
          setError(err instanceof Error ? err.message : '获取统计失败');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [authInfo, personalView, revision]);

  const toggleUserExpanded = useCallback((username: string) => {
    setExpandedUsers((prev) => {
      const next = new Set(prev);
      if (next.has(username)) {
        next.delete(username);
      } else {
        next.add(username);
      }
      return next;
    });
  }, []);

  const handlePlayRecord = useCallback(
    (record: PlayRecord) => {
      const searchTitle = record.search_title || record.title;
      const params = new URLSearchParams({
        title: record.title,
        year: record.year,
        stitle: searchTitle,
        stype: record.total_episodes > 1 ? 'tv' : 'movie',
      });

      router.push(`/play?${params.toString()}`);
    },
    [router],
  );

  useEffect(() => {
    if (!authInfo) {
      // 未登录：弹出登录弹窗（页面停留在权限检查态，登录成功后整页刷新）
      openLoginModal();
    }
  }, [authInfo]);

  useEffect(() => {
    if (!authInfo || !personalView) return;
    const controller = new AbortController();
    const update = async (force: boolean) => {
      try {
        await checkWatchingUpdates(force);
        if (!controller.signal.aborted)
          setWatchingUpdates(getDetailedWatchingUpdates());
      } catch (error) {
        console.error('获取追更提醒失败', error);
      }
    };
    const force = forceWatchingRefresh.current;
    forceWatchingRefresh.current = false;
    const init = async () => {
      const cached = getDetailedWatchingUpdates();
      if (cached) {
        await Promise.resolve();
        if (!controller.signal.aborted) setWatchingUpdates(cached);
      }
      if (!cached || force) await update(force);
    };
    void init();
    const onRecordsChange = () => {
      forceClearWatchingUpdatesCache();
      void update(true);
    };
    window.addEventListener('playRecordsUpdated', onRecordsChange);
    return () => {
      controller.abort();
      window.removeEventListener('playRecordsUpdated', onRecordsChange);
    };
  }, [authInfo, personalView, revision]);

  if (!authInfo) {
    return (
      <div className='text-center py-12'>
        <div className='inline-flex items-center space-x-2 text-gray-600 dark:text-gray-400'>
          <svg
            className='w-6 h-6 animate-spin'
            fill='none'
            stroke='currentColor'
            viewBox='0 0 24 24'
          >
            <path
              strokeLinecap='round'
              strokeLinejoin='round'
              strokeWidth='2'
              d='M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15'
            />
          </svg>
          <span>检查权限中...</span>
        </div>
      </div>
    );
  }

  if (!isAdmin && loading && !userStats) {
    return (
      <div className='text-center py-12'>
        <div className='inline-flex items-center space-x-2 text-gray-600 dark:text-gray-400'>
          <svg
            className='w-6 h-6 animate-spin'
            fill='none'
            stroke='currentColor'
            viewBox='0 0 24 24'
          >
            <path
              strokeLinecap='round'
              strokeLinejoin='round'
              strokeWidth='2'
              d='M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15'
            />
          </svg>
          <span>正在加载{isAdmin ? '播放统计' : '个人统计'}...</span>
        </div>
      </div>
    );
  }

  if (isAdmin) {
    return (
      <AdminStatsPanel
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onRefresh={handleRefreshClick}
        loading={loading}
        error={error}
        statsData={statsData}
        userStats={userStats}
        watchingUpdates={watchingUpdates}
        expandedUsers={expandedUsers}
        toggleUserExpanded={toggleUserExpanded}
        handlePlayRecord={handlePlayRecord}
        revision={revision}
        showBackToTop={showBackToTop}
        scrollToTop={scrollToTop}
      />
    );
  }

  if (!isAdmin && userStats) {
    return (
      <PersonalStatsPanel
        userStats={userStats}
        loading={loading}
        error={error}
        onRefresh={handleRefreshClick}
        watchingUpdates={watchingUpdates}
        revision={revision}
        handlePlayRecord={handlePlayRecord}
        showBackToTop={showBackToTop}
        scrollToTop={scrollToTop}
      />
    );
  }

  return (
    <div className='mx-auto max-w-xl space-y-4 px-4 py-12 text-center'>
      <h1 className='text-xl font-bold'>个人统计</h1>
      <p role='alert' className='text-sm text-gray-400'>
        {error || '暂无可显示的数据'}
      </p>
      <button
        onClick={handleRefreshClick}
        className='rounded-full bg-[#90ef38] px-5 py-2 text-sm font-semibold text-[#13200e]'
      >
        重新加载
      </button>
    </div>
  );
};

export default PlayStatsPage;
