'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { logAccess } from '@/lib/access-log';
import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { toDateKey } from '@/lib/date-utils';
import { openLoginModal } from '@/lib/login-modal';
import { PlayRecord, ReleaseCalendarItem, UserPlayStat } from '@/lib/types';
import {
  checkWatchingUpdates,
  forceClearWatchingUpdatesCache,
  getDetailedWatchingUpdates,
  type WatchingUpdate,
} from '@/lib/watching-updates';
import { useBackToTopController } from '@/hooks/useBackToTopController';

import PageLayout from '@/components/PageLayout';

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

const PlayStatsPage = () => {
  const router = useRouter();
  const [statsData, setStatsData] = useState<PlayStatsResult | null>(null);

  // 📊 记录播放统计页面访问 (必须在组件顶层调用)
  useEffect(() => {
    logAccess('play_stats_page', {
      loadTime: Date.now(),
    });
  }, []); // 只在组件挂载时记录一次
  const [userStats, setUserStats] = useState<
    (UserPlayStat & { registrationDays: number }) | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedUsers, setExpandedUsers] = useState<Set<string>>(new Set());
  const [authInfo, setAuthInfo] = useState<{
    username?: string;
    role?: string;
  } | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const { scrollToTop } = useBackToTopController({ setShowBackToTop });
  const [watchingUpdates, setWatchingUpdates] = useState<WatchingUpdate | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState<'admin' | 'personal'>('admin');
  const [upcomingReleases, setUpcomingReleases] = useState<
    ReleaseCalendarItem[]
  >([]);
  const [upcomingLoading, setUpcomingLoading] = useState(false);
  const [upcomingInitialized, setUpcomingInitialized] = useState(false);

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

  const fetchUpcomingReleases = useCallback(async (signal: AbortSignal) => {
    try {
      setUpcomingLoading(true);

      const today = new Date();
      const twoWeeks = new Date(today);
      twoWeeks.setDate(today.getDate() + 14);

      const response = await fetch(
        `/api/release-calendar?dateFrom=${toDateKey(today)}&dateTo=${toDateKey(twoWeeks)}`,
        { signal },
      );

      if (response.ok) {
        const data = await response.json();
        if (!signal.aborted) setUpcomingReleases(data.items || []);
      } else {
        setUpcomingReleases([]);
      }
    } catch {
      if (!signal.aborted) setUpcomingReleases([]);
    } finally {
      if (!signal.aborted) {
        setUpcomingLoading(false);
        setUpcomingInitialized(true);
      }
    }
  }, []);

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

  const navigateToReleaseCalendar = useCallback(() => {
    router.push('/release-calendar');
  }, [router]);

  useEffect(() => {
    const auth = getAuthInfoFromBrowserCookie();
    if (!auth || !auth.username) {
      // 未登录：弹出登录弹窗（页面停留在权限检查态，登录成功后整页刷新）
      openLoginModal();
      return;
    }

    setAuthInfo(auth);
    setIsAdmin(auth.role === 'admin' || auth.role === 'owner');
  }, []);

  useEffect(() => {
    if (!authInfo || !personalView) return;
    const controller = new AbortController();
    void fetchUpcomingReleases(controller.signal);
    const update = async (force: boolean) => {
      try {
        await checkWatchingUpdates(force);
        if (!controller.signal.aborted)
          setWatchingUpdates(getDetailedWatchingUpdates());
      } catch (error) {
        console.error('获取追更提醒失败', error);
      }
    };
    const cached = getDetailedWatchingUpdates();
    if (cached) setWatchingUpdates(cached);
    const force = forceWatchingRefresh.current;
    forceWatchingRefresh.current = false;
    if (!cached || force) void update(force);
    const onRecordsChange = () => {
      forceClearWatchingUpdatesCache();
      void update(true);
    };
    window.addEventListener('playRecordsUpdated', onRecordsChange);
    return () => {
      controller.abort();
      window.removeEventListener('playRecordsUpdated', onRecordsChange);
    };
  }, [authInfo, personalView, revision, fetchUpcomingReleases]);

  if (!authInfo) {
    return (
      <PageLayout activePath='/play-stats'>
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
      </PageLayout>
    );
  }

  if (!isAdmin && loading && !userStats) {
    return (
      <PageLayout activePath='/play-stats'>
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
      </PageLayout>
    );
  }

  if (isAdmin) {
    return (
      <PageLayout activePath='/play-stats'>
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
          upcomingReleases={upcomingReleases}
          upcomingLoading={upcomingLoading}
          upcomingInitialized={upcomingInitialized}
          onNavigateReleaseCalendar={navigateToReleaseCalendar}
          showBackToTop={showBackToTop}
          scrollToTop={scrollToTop}
        />
      </PageLayout>
    );
  }

  if (!isAdmin && userStats) {
    return (
      <PageLayout activePath='/play-stats'>
        <PersonalStatsPanel
          userStats={userStats}
          loading={loading}
          error={error}
          onRefresh={handleRefreshClick}
          watchingUpdates={watchingUpdates}
          upcomingReleases={upcomingReleases}
          upcomingLoading={upcomingLoading}
          upcomingInitialized={upcomingInitialized}
          onNavigateReleaseCalendar={navigateToReleaseCalendar}
          handlePlayRecord={handlePlayRecord}
          showBackToTop={showBackToTop}
          scrollToTop={scrollToTop}
        />
      </PageLayout>
    );
  }

  return (
    <PageLayout activePath='/play-stats'>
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
    </PageLayout>
  );
};

export default PlayStatsPage;
