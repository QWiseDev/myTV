'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { SourceTestResult } from '@/lib/source-test';
import { SearchResult } from '@/lib/types';
import { usePlayTester } from '@/hooks/usePlayTester';

import { ExclamationTriangleIcon } from '@/components/OutlineIcons';
import { PlayTesterDrawer } from '@/components/PlayTesterDrawer';
import {
  SourcePlayStatusBadge,
  SourceStatusIcon,
} from '@/components/source-test/SourcePlayStatusBadge';
import { SourceResultsDrawer } from '@/components/source-test/SourceResultsDrawer';
import { SourceTestControls } from '@/components/source-test/SourceTestControls';
import { SourceTestRow } from '@/components/source-test/SourceTestRow';
import { SourceTestStatsPanel } from '@/components/source-test/SourceTestStatsPanel';
import {
  computeSourceTestStats,
  sortApiSources,
  type SortKey,
  type SortOrder,
} from '@/components/source-test/sourceTestUtils';
import { useSourceTestRunner } from '@/components/source-test/useSourceTestRunner';

const emptySubscribe = () => () => {};

export default function SourceTestModule() {
  const [testResults, setTestResults] = useState<Map<string, SourceTestResult>>(
    new Map(),
  );
  const [selectedResults, setSelectedResults] = useState<SearchResult[]>([]);
  const [showResultsModal, setShowResultsModal] = useState(false);
  const [isDrawerAnimating, setIsDrawerAnimating] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('default');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const isMountedRef = useRef(true);
  const drawerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (drawerTimerRef.current) {
        clearTimeout(drawerTimerRef.current);
        drawerTimerRef.current = null;
      }
    };
  }, []);

  const {
    playTestStatuses,
    playTester,
    playDrawerAnimating,
    playerState,
    videoRef,
    updatePlayStatus,
    handleOpenPlayTester,
    handleClosePlayTester,
    handleSelectPlayResult,
    handleSelectPlayLine,
    handleSelectPlayEpisode,
  } = usePlayTester({ testResults });

  const handleClosePlayTesterRef = useRef(handleClosePlayTester);
  useEffect(() => {
    handleClosePlayTesterRef.current = handleClosePlayTester;
  }, [handleClosePlayTester]);

  const {
    sources,
    searchKeyword,
    setSearchKeyword,
    isTestingAll,
    onlyEnabled,
    setOnlyEnabled,
    isAutoTestingVideos,
    autoPlayTest,
    setAutoPlayTest,
    handleTestSingle,
    handleTestAll,
    handleAutoTestVideos,
    toggleSource,
  } = useSourceTestRunner({
    testResults,
    setTestResults,
    updatePlayStatus,
  });

  const handleViewResults = useCallback((results: SearchResult[]) => {
    if (drawerTimerRef.current) {
      clearTimeout(drawerTimerRef.current);
      drawerTimerRef.current = null;
    }
    setSelectedResults(results);
    setShowResultsModal(true);
    drawerTimerRef.current = setTimeout(() => {
      drawerTimerRef.current = null;
      if (isMountedRef.current) setIsDrawerAnimating(true);
    }, 10);
  }, []);

  const handleCloseDrawer = useCallback(() => {
    if (drawerTimerRef.current) {
      clearTimeout(drawerTimerRef.current);
      drawerTimerRef.current = null;
    }
    setIsDrawerAnimating(false);
    drawerTimerRef.current = setTimeout(() => {
      drawerTimerRef.current = null;
      if (isMountedRef.current) setShowResultsModal(false);
    }, 300);
  }, []);

  useEffect(() => {
    if (showResultsModal || playTester.visible) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [showResultsModal, playTester.visible]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showResultsModal) {
          handleCloseDrawer();
        }
        if (playTester.visible) {
          handleClosePlayTesterRef.current();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showResultsModal, playTester.visible, handleCloseDrawer]);

  const stats = useMemo(
    () => computeSourceTestStats(testResults, playTestStatuses),
    [testResults, playTestStatuses],
  );

  const sortedSources = useMemo(
    () =>
      sortApiSources(sources, {
        onlyEnabled,
        sortKey,
        sortOrder,
        testResults,
        playTestStatuses,
      }),
    [onlyEnabled, sources, sortKey, sortOrder, testResults, playTestStatuses],
  );

  return (
    <div className='max-w-7xl mx-auto p-3 sm:p-4 space-y-4 sm:space-y-6'>
      <div className='text-center'>
        <h1 className='text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-2'>
          源检测工具
        </h1>
        <p className='text-sm sm:text-base text-gray-600 dark:text-gray-400'>
          测试各个源的搜索功能和响应速度，自动检测视频播放可用性，方便管理员禁用不可播放的源
          {autoPlayTest && (
            <span className='block text-xs sm:text-sm text-purple-600 dark:text-purple-400 mt-1'>
              🎬 自动播放测试已启用 - 搜索测试完成后将自动进行视频播放测试
            </span>
          )}
        </p>
      </div>

      <SourceTestControls
        searchKeyword={searchKeyword}
        onSearchKeywordChange={setSearchKeyword}
        onlyEnabled={onlyEnabled}
        onOnlyEnabledChange={setOnlyEnabled}
        autoPlayTest={autoPlayTest}
        onAutoPlayTestChange={setAutoPlayTest}
        isTestingAll={isTestingAll}
        isAutoTestingVideos={isAutoTestingVideos}
        sourcesCount={sources.length}
        hasSuccessResult={stats.success > 0}
        onTestAll={handleTestAll}
        onManualAutoTestVideos={() => handleAutoTestVideos(true)}
      />

      {testResults.size > 0 && (
        <SourceTestStatsPanel
          stats={stats}
          isAutoTestingVideos={isAutoTestingVideos}
        />
      )}

      <div className='bg-white dark:bg-gray-800 rounded-lg p-4 sm:p-6 shadow-sm'>
        <div className='flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4'>
          <h3 className='text-base sm:text-lg font-semibold text-gray-900 dark:text-white'>
            源列表 ({sources.length} 个源)
          </h3>
          <div className='flex items-center gap-2 sm:gap-3 flex-wrap'>
            <label className='text-xs sm:text-sm text-gray-600 dark:text-gray-300'>
              排序
            </label>
            <select
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              className='text-xs sm:text-sm border border-gray-300 dark:border-gray-600 rounded-lg px-2 sm:px-3 py-1.5 bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent'
            >
              <option value='default'>默认顺序</option>
              <option value='status'>状态</option>
              <option value='responseTime'>耗时</option>
              <option value='resultCount'>结果数</option>
              <option value='matchRate'>相关率</option>
              <option value='playStatus'>播放状态</option>
              <option value='name'>名称</option>
            </select>
            <button
              onClick={() =>
                setSortOrder((p) => (p === 'asc' ? 'desc' : 'asc'))
              }
              className='text-xs sm:text-sm px-2 sm:px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors'
              title='切换升序/降序'
            >
              {sortOrder === 'asc' ? '↑ 升序' : '↓ 降序'}
            </button>
          </div>
        </div>

        <div className='space-y-3'>
          {sortedSources.map((source) => {
            const result = testResults.get(source.key);
            return (
              <SourceTestRow
                key={source.key}
                source={source}
                result={result}
                statusIcon={
                  <SourceStatusIcon
                    status={result?.status || 'pending'}
                    disabled={source.disabled}
                  />
                }
                playStatus={
                  <SourcePlayStatusBadge
                    playStatus={playTestStatuses.get(source.key)}
                  />
                }
                onViewResults={handleViewResults}
                onOpenPlayTester={handleOpenPlayTester}
                onTestSingle={handleTestSingle}
                onToggleSource={toggleSource}
              />
            );
          })}
        </div>
      </div>

      <SourceResultsDrawer
        mounted={mounted}
        show={showResultsModal}
        animating={isDrawerAnimating}
        selectedResults={selectedResults}
        searchKeyword={searchKeyword}
        onClose={handleCloseDrawer}
      />

      <PlayTesterDrawer
        mounted={mounted}
        playTester={playTester}
        playDrawerAnimating={playDrawerAnimating}
        playerState={playerState}
        videoRef={videoRef}
        handleClosePlayTester={handleClosePlayTester}
        handleSelectPlayResult={handleSelectPlayResult}
        handleSelectPlayLine={handleSelectPlayLine}
        handleSelectPlayEpisode={handleSelectPlayEpisode}
      />

      {sources.length === 0 && (
        <div className='text-center py-12'>
          <ExclamationTriangleIcon className='w-12 h-12 text-gray-400 mx-auto mb-4' />
          <p className='text-gray-600 dark:text-gray-400'>正在加载源列表...</p>
        </div>
      )}
    </div>
  );
}
