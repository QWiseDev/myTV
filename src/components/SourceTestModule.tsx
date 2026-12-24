'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { runWithConcurrency } from '@/lib/concurrency';
import {
  type ApiSite,
  autoTestVideoPlayback,
  getAllApiSites,
  type SourceTestResult,
  testSource,
} from '@/lib/source-test';
import { SearchResult } from '@/lib/types';
import { PlayTestStatus, usePlayTester } from '@/hooks/usePlayTester';

import {
  ArrowPathIcon,
  CheckCircleIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  MagnifyingGlassIcon,
  PlayIcon,
  XCircleIcon,
} from '@/components/OutlineIcons';
import { PlayTesterDrawer } from '@/components/PlayTesterDrawer';
import { SourceResultsDrawer } from '@/components/source-test/SourceResultsDrawer';
import { SourceTestRow } from '@/components/source-test/SourceTestRow';

type SortKey =
  | 'status'
  | 'responseTime'
  | 'resultCount'
  | 'matchRate'
  | 'playStatus'
  | 'name'
  | 'default';

const emptySubscribe = () => () => {};

export default function SourceTestModule() {
  const [sources, setSources] = useState<ApiSite[]>([]);
  const [searchKeyword, setSearchKeyword] = useState('斗罗大陆');
  const [testResults, setTestResults] = useState<Map<string, SourceTestResult>>(
    new Map(),
  );
  const [isTestingAll, setIsTestingAll] = useState(false);
  const [selectedResults, setSelectedResults] = useState<SearchResult[]>([]);
  const [showResultsModal, setShowResultsModal] = useState(false);
  const [isDrawerAnimating, setIsDrawerAnimating] = useState(false);
  const [onlyEnabled, setOnlyEnabled] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>('default');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const [isAutoTestingVideos, setIsAutoTestingVideos] = useState(false);
  const [autoPlayTest, setAutoPlayTest] = useState(false); // 是否自动进行播放测试
  const isMountedRef = useRef(true);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const testAllRunIdRef = useRef(0);
  const isAutoTestingRef = useRef(false);
  const drawerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    const timers = timersRef.current;
    return () => {
      isMountedRef.current = false;
      testAllRunIdRef.current += 1;
      if (drawerTimerRef.current) {
        clearTimeout(drawerTimerRef.current);
        drawerTimerRef.current = null;
      }
      timers.forEach((timerId) => clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const scheduleTimeout = (fn: () => void, ms: number) => {
    const timerId = setTimeout(() => {
      timersRef.current.delete(timerId);
      if (isMountedRef.current) {
        fn();
      }
    }, ms);
    timersRef.current.add(timerId);
    return timerId;
  };

  // 播放检测：抽屉状态、播放探测与自动检测（拆分至 usePlayTester）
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

  // 加载所有源
  useEffect(() => {
    let cancelled = false;
    getAllApiSites()
      .then((list) => {
        if (!cancelled) setSources(list);
      })
      .catch((error) => {
        if (!cancelled) {
          console.error('加载源列表失败:', error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 测试单个源
  const handleTestSingle = async (sourceKey: string) => {
    if (!searchKeyword.trim()) {
      alert('请输入搜索关键词');
      return;
    }

    const source = sources.find((s) => s.key === sourceKey);
    if (!source) return;

    setTestResults((prev) => {
      const next = new Map(prev);
      next.set(sourceKey, {
        source: sourceKey,
        sourceName: source.name,
        status: 'testing',
        results: [],
        disabled: source.disabled,
      });
      return next;
    });

    const result = await testSource(sourceKey, searchKeyword);
    result.sourceName = source.name;
    result.disabled = source.disabled;

    setTestResults((prev) => {
      const next = new Map(prev);
      next.set(sourceKey, result);
      return next;
    });
  };

  // 测试所有源
  const handleTestAll = async () => {
    if (!searchKeyword.trim()) {
      alert('请输入搜索关键词');
      return;
    }

    const runId = ++testAllRunIdRef.current;
    const isActiveRun = () =>
      isMountedRef.current && testAllRunIdRef.current === runId;

    setIsTestingAll(true);

    // 初始化所有源的状态
    const initialResults = new Map<string, SourceTestResult>();
    const scope = onlyEnabled ? sources.filter((s) => !s.disabled) : sources;
    scope.forEach((source) => {
      initialResults.set(source.key, {
        source: source.key,
        sourceName: source.name,
        status: 'pending',
        results: [],
        disabled: source.disabled,
      });
    });
    setTestResults(initialResults);

    const collectedResults: SourceTestResult[] = [];

    // 受限并发测试范围内的源，避免一次性打满浏览器连接池
    await runWithConcurrency(scope, 8, async (source) => {
      if (!isActiveRun()) return;
      // 更新状态为测试中
      setTestResults((prev) => {
        const next = new Map(prev);
        const existing = prev.get(source.key);
        next.set(source.key, {
          ...(existing ?? {
            source: source.key,
            sourceName: source.name,
            results: [],
            disabled: source.disabled,
          }),
          status: 'testing',
        });
        return next;
      });

      try {
        const result = await testSource(source.key, searchKeyword);
        result.sourceName = source.name;
        result.disabled = source.disabled;
        if (!isActiveRun()) return;
        collectedResults.push(result);

        // 不可变更新 Map，避免 StrictMode 下原地修改 prev 状态
        setTestResults((prev) => {
          const next = new Map(prev);
          next.set(source.key, result);
          return next;
        });
      } catch (error) {
        if (!isActiveRun()) return;
        const failedResult: SourceTestResult = {
          source: source.key,
          sourceName: source.name,
          status: 'error',
          error: error instanceof Error ? error.message : '测试失败',
          results: [],
          disabled: source.disabled,
        };
        setTestResults((prev) => {
          const next = new Map(prev);
          next.set(source.key, failedResult);
          return next;
        });
      }
    });

    if (!isActiveRun()) return;
    setIsTestingAll(false);

    // 自动播放测试：直接用本轮结果判断，读 state 会拿到闭包旧值
    if (autoPlayTest) {
      const successfulResults = collectedResults
        .filter((item) => item.status === 'success' && item.results.length > 0)
        .map((item) => [item.source, item] as [string, SourceTestResult]);

      if (successfulResults.length > 0 && isActiveRun()) {
        scheduleTimeout(() => {
          if (isActiveRun()) {
            void handleAutoTestVideos(false, successfulResults);
          }
        }, 100);
      }
    }
  };

  // 自动测试视频播放功能
  // presetResults：handleTestAll 自动触发时直接携带本轮结果，避免闭包旧值
  const handleAutoTestVideos = async (
    showAlert = true,
    presetResults?: Array<[string, SourceTestResult]>,
  ) => {
    if (isAutoTestingRef.current) return;
    if (!searchKeyword.trim()) {
      if (showAlert) alert('请输入搜索关键词');
      return;
    }

    // 未显式传入结果时（按钮入口）从当前 state 读取
    const successfulResults =
      presetResults ??
      Array.from(testResults.entries()).filter(
        ([, result]) =>
          result.status === 'success' && result.results.length > 0,
      );

    // 确保有测试结果
    if (successfulResults.length === 0) {
      if (showAlert) alert('请先运行搜索测试');
      return;
    }

    isAutoTestingRef.current = true;
    setIsAutoTestingVideos(true);

    try {
      // 对所有成功的源进行视频测试
      for (const [sourceKey, result] of successfulResults) {
        if (!isMountedRef.current) break;
        try {
          // 更新状态为测试中
          updatePlayStatus(sourceKey, {
            status: 'testing',
            message: '自动视频测试中...',
          });

          // 执行视频测试
          const videoTestResult = await autoTestVideoPlayback(
            sourceKey,
            result.sourceName,
            result.results,
          );
          if (!isMountedRef.current) break;

          // 更新测试状态
          updatePlayStatus(sourceKey, {
            status: videoTestResult.success ? 'success' : 'error',
            url: videoTestResult.url,
            message: videoTestResult.message,
            autoTested: true,
          });
        } catch (error) {
          if (!isMountedRef.current) break;
          console.error('单个源测试失败:', sourceKey, error);
          updatePlayStatus(sourceKey, {
            status: 'error',
            message: `自动测试失败: ${error instanceof Error ? error.message : '未知错误'}`,
            autoTested: true,
          });
        }
      }
    } catch (error) {
      console.error('自动视频测试过程中发生错误:', error);
    } finally {
      isAutoTestingRef.current = false;
      if (isMountedRef.current) {
        setIsAutoTestingVideos(false);

        if (showAlert) {
          alert(`自动视频测试完成！共测试 ${successfulResults.length} 个源`);
        }
      }
    }
  };

  // 查看详细结果
  const handleViewResults = (results: SearchResult[]) => {
    if (drawerTimerRef.current) {
      clearTimeout(drawerTimerRef.current);
      drawerTimerRef.current = null;
    }
    setSelectedResults(results);
    setShowResultsModal(true);
    // 延迟触发动画，确保元素已渲染
    drawerTimerRef.current = setTimeout(() => {
      drawerTimerRef.current = null;
      if (isMountedRef.current) setIsDrawerAnimating(true);
    }, 10);
  };

  // 关闭抽屉
  const handleCloseDrawer = () => {
    if (drawerTimerRef.current) {
      clearTimeout(drawerTimerRef.current);
      drawerTimerRef.current = null;
    }
    setIsDrawerAnimating(false);
    // 等待动画完成后再隐藏
    drawerTimerRef.current = setTimeout(() => {
      drawerTimerRef.current = null;
      if (isMountedRef.current) setShowResultsModal(false);
    }, 300);
  };

  // 防止滚动穿透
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

  // ESC键关闭抽屉
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showResultsModal) {
          handleCloseDrawer();
        }
        if (playTester.visible) {
          handleClosePlayTester();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 刻意窄依赖：仅在两个抽屉可见性变化时重绑 ESC 监听；handleClosePlayTester 为每渲染重建的普通函数，加入依赖会导致每渲染解绑/重绑
  }, [showResultsModal, playTester.visible]);

  // 启用/禁用源
  const toggleSource = async (source: ApiSite) => {
    try {
      const action = source.disabled ? 'enable' : 'disable';
      const resp = await fetch('/api/admin/source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, key: source.key }),
      });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || `操作失败(${resp.status})`);
      }
      // 本地更新状态
      setSources((prev) =>
        prev.map((s) =>
          s.key === source.key ? { ...s, disabled: !s.disabled } : s,
        ),
      );
      setTestResults((prev) => {
        const next = new Map(prev);
        next.set(source.key, {
          ...(prev.get(source.key) || {
            source: source.key,
            sourceName: source.name,
            status: 'pending',
            results: [],
          }),
          disabled: !source.disabled,
        });
        return next;
      });
    } catch (e) {
      alert(e instanceof Error ? e.message || '操作失败' : '操作失败');
    }
  };

  // 统计信息：单次遍历计数，仅在测试结果变化时重算（测试期间每个结果回写都会触发渲染）
  const stats = useMemo(() => {
    const results = Array.from(testResults.values());
    const enabledTotals = {
      total: 0,
      success: 0,
      error: 0,
      timeout: 0,
      testing: 0,
    };
    const disabledTotals = {
      total: 0,
      success: 0,
      error: 0,
      timeout: 0,
      testing: 0,
    };

    for (const r of results) {
      const bucket = r.disabled ? disabledTotals : enabledTotals;
      bucket.total++;
      if (
        r.status === 'success' ||
        r.status === 'error' ||
        r.status === 'timeout' ||
        r.status === 'testing'
      ) {
        bucket[r.status]++;
      }
    }

    // 视频测试统计
    let videoTested = 0;
    let videoSuccess = 0;
    let videoError = 0;
    let autoTested = 0;
    for (const p of Array.from(playTestStatuses.values())) {
      if (p.status !== 'idle') videoTested++;
      if (p.status === 'success') videoSuccess++;
      if (p.status === 'error') videoError++;
      if (p.autoTested) autoTested++;
    }

    return {
      total: results.length,
      success: enabledTotals.success + disabledTotals.success,
      error: enabledTotals.error + disabledTotals.error,
      timeout: enabledTotals.timeout + disabledTotals.timeout,
      testing: enabledTotals.testing + disabledTotals.testing,
      enabledTotal: enabledTotals.total,
      enabledSuccess: enabledTotals.success,
      enabledError: enabledTotals.error,
      enabledTimeout: enabledTotals.timeout,
      enabledTesting: enabledTotals.testing,
      disabledTotal: disabledTotals.total,
      disabledSuccess: disabledTotals.success,
      disabledError: disabledTotals.error,
      disabledTimeout: disabledTotals.timeout,
      disabledTesting: disabledTotals.testing,
      videoTested,
      videoSuccess,
      videoError,
      autoTested,
    };
  }, [testResults, playTestStatuses]);

  // 状态图标
  const getStatusIcon = (status: string, disabled?: boolean) => {
    if (disabled) {
      return (
        <div className='w-4 h-4 rounded-full bg-gray-400' title='已禁用' />
      );
    }

    switch (status) {
      case 'testing':
        return <ArrowPathIcon className='w-4 h-4 animate-spin text-blue-500' />;
      case 'success':
        return <CheckCircleIcon className='w-4 h-4 text-green-500' />;
      case 'error':
        return <XCircleIcon className='w-4 h-4 text-red-500' />;
      case 'timeout':
        return <ClockIcon className='w-4 h-4 text-yellow-500' />;
      default:
        return <div className='w-4 h-4 rounded-full bg-gray-300' />;
    }
  };

  const renderPlayStatus = (sourceKey: string) => {
    const ps = playTestStatuses.get(sourceKey);
    if (!ps) {
      return (
        <div className='text-xs text-gray-500 dark:text-gray-400'>
          播放检测：未测试
        </div>
      );
    }
    const colorMap: Record<PlayTestStatus['status'], string> = {
      idle: 'text-gray-500',
      testing: 'text-blue-600',
      success: 'text-green-600',
      error: 'text-red-600',
    };
    const labelMap: Record<PlayTestStatus['status'], string> = {
      idle: '未测试',
      testing: '检测中',
      success: '可播放',
      error: '异常',
    };
    return (
      <div className='space-y-1'>
        <div
          className={`text-xs font-medium ${colorMap[ps.status]} flex items-center gap-1`}
          title={ps.message || ps.url}
        >
          <PlayIcon className='w-4 h-4' />
          <span>
            播放检测：{labelMap[ps.status]}
            {ps.autoTested && ' (自动)'}
            {ps.checkedAt
              ? ` (${new Date(ps.checkedAt).toLocaleTimeString()})`
              : ''}
          </span>
        </div>

        {/* HLS 流信息显示 */}
        {ps.streamInfo && (
          <div className='text-xs text-gray-600 dark:text-gray-400 space-y-1'>
            <div className='flex items-center gap-2'>
              <span className='font-medium'>HLS流:</span>
              <span>{ps.totalStreams}个清晰度</span>
              {ps.resolution && <span>• {ps.resolution}</span>}
              {ps.bandwidth && <span>• {ps.bandwidth}</span>}
            </div>
            {(ps.maxResolution || ps.minResolution) && (
              <div className='flex items-center gap-2'>
                <span className='font-medium'>分辨率:</span>
                <span>
                  {ps.minResolution} - {ps.maxResolution}
                </span>
              </div>
            )}
            {ps.codecSet && (
              <div className='flex items-center gap-2'>
                <span className='font-medium'>编码:</span>
                <span className='text-xs truncate max-w-[200px]'>
                  {ps.codecSet}
                </span>
              </div>
            )}
            {ps.bandwidthRange && (
              <div className='flex items-center gap-2'>
                <span className='font-medium'>带宽范围:</span>
                <span>{ps.bandwidthRange}</span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // 计算排序后的源列表（useMemo 缓存，避免每次渲染全量重排序）
  const sortedSources = useMemo(() => {
    const scope = onlyEnabled ? sources.filter((s) => !s.disabled) : sources;

    // 如果是默认排序，保持原始顺序，不排序
    if (sortKey === 'default') {
      return scope;
    }

    const statusWeight = (s?: SourceTestResult) => {
      // 数值越大表示越靠后（差）
      if (!s) return 4; // 未测试
      switch (s.status) {
        case 'success':
          return 0;
        case 'testing':
          return 1;
        case 'timeout':
          return 2;
        case 'error':
          return 3;
        case 'pending':
        default:
          return 4;
      }
    };

    const playStatusWeight = (sourceKey: string) => {
      const playStatus = playTestStatuses.get(sourceKey);
      if (!playStatus) return 5; // 未测试
      switch (playStatus.status) {
        case 'success':
          return 0;
        case 'testing':
          return 1;
        case 'error':
          return 2;
        case 'idle':
        default:
          return 5;
      }
    };

    const metric = (src: ApiSite) => {
      const r = testResults.get(src.key);
      switch (sortKey) {
        case 'status':
          return statusWeight(r);
        case 'responseTime':
          return r?.responseTime ?? Number.POSITIVE_INFINITY;
        case 'resultCount': {
          const resultCount = r?.resultCount;
          return typeof resultCount === 'number'
            ? resultCount
            : r?.results?.length || 0;
        }
        case 'matchRate': {
          const matchRate = r?.matchRate;
          return typeof matchRate === 'number' ? matchRate : -1; // 未测试置为-1，降序时排后
        }
        case 'playStatus':
          return playStatusWeight(src.key);
        case 'name':
          return src.name.toLowerCase();
        default:
          return 0;
      }
    };

    const arr = [...scope];
    arr.sort((a, b) => {
      const va = metric(a);
      const vb = metric(b);
      // 两分支全覆盖，无需初始化
      let cmp: number;
      if (sortKey === 'name') {
        cmp = String(va).localeCompare(String(vb));
      } else {
        const na = Number(va);
        const nb = Number(vb);
        if (Number.isNaN(na) && Number.isNaN(nb)) cmp = 0;
        else if (Number.isNaN(na)) cmp = 1;
        else if (Number.isNaN(nb)) cmp = -1;
        else cmp = na === nb ? 0 : na < nb ? -1 : 1;
      }
      // desc 表示大的在前（除 status 的权重外，我们已经用数值大小语义保持一致）
      return sortOrder === 'desc' ? -cmp : cmp;
    });
    return arr;
  }, [onlyEnabled, sources, sortKey, sortOrder, testResults, playTestStatuses]);

  return (
    <div className='max-w-7xl mx-auto p-3 sm:p-4 space-y-4 sm:space-y-6'>
      {/* 标题 */}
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

      {/* 搜索控制 */}
      <div className='bg-white dark:bg-gray-800 rounded-lg p-4 sm:p-6 shadow-sm'>
        <div className='flex flex-col gap-3 sm:gap-4'>
          <div className='flex-1'>
            <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
              搜索关键词
            </label>
            <div className='relative'>
              <MagnifyingGlassIcon className='absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400' />
              <input
                type='text'
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                placeholder='输入要搜索的内容...'
                className='w-full pl-10 pr-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg 
                         bg-white dark:bg-gray-700 text-gray-900 dark:text-white
                         focus:ring-2 focus:ring-blue-500 focus:border-transparent'
              />
            </div>
          </div>

          <div className='flex flex-col sm:flex-row items-stretch sm:items-end gap-3'>
            <div className='flex flex-col sm:flex-row gap-3 sm:gap-4 flex-1'>
              <label className='flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 px-1'>
                <input
                  type='checkbox'
                  className='w-4 h-4 rounded border-gray-300 dark:border-gray-600'
                  checked={onlyEnabled}
                  onChange={(e) => setOnlyEnabled(e.target.checked)}
                />
                仅测试启用源
              </label>

              <label className='flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 px-1'>
                <input
                  type='checkbox'
                  className='w-4 h-4 rounded border-gray-300 dark:border-gray-600'
                  checked={autoPlayTest}
                  onChange={(e) => setAutoPlayTest(e.target.checked)}
                />
                自动播放测试
              </label>
            </div>

            <div className='flex flex-col sm:flex-row gap-2'>
              <button
                onClick={handleTestAll}
                disabled={
                  isTestingAll || !searchKeyword.trim() || sources.length === 0
                }
                className='px-4 sm:px-6 py-2.5 sm:py-2 bg-green-600 text-white rounded-lg hover:bg-green-700
                         disabled:bg-gray-400 disabled:cursor-not-allowed
                         flex items-center justify-center gap-2 whitespace-nowrap transition-colors'
              >
                {isTestingAll ? (
                  <ArrowPathIcon className='w-4 h-4 animate-spin' />
                ) : (
                  <PlayIcon className='w-4 h-4' />
                )}
                测试所有源
              </button>

              <button
                onClick={() => handleAutoTestVideos(true)}
                disabled={
                  isAutoTestingVideos ||
                  testResults.size === 0 ||
                  !Array.from(testResults.values()).some(
                    (r) => r.status === 'success',
                  )
                }
                className='px-4 sm:px-6 py-2.5 sm:py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700
                         disabled:bg-gray-400 disabled:cursor-not-allowed
                         flex items-center justify-center gap-2 whitespace-nowrap transition-colors'
              >
                {isAutoTestingVideos ? (
                  <ArrowPathIcon className='w-4 h-4 animate-spin' />
                ) : (
                  <PlayIcon className='w-4 h-4' />
                )}
                手动视频测试
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 统计信息 */}
      {testResults.size > 0 && (
        <div className='bg-white dark:bg-gray-800 rounded-lg p-4 sm:p-6 shadow-sm'>
          <h3 className='text-base sm:text-lg font-semibold text-gray-900 dark:text-white mb-3 sm:mb-4'>
            测试统计
          </h3>

          {/* 搜索测试统计 */}
          <div className='mb-4'>
            <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
              搜索测试
            </h4>
            <div className='grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4'>
              <div className='text-center'>
                <div className='text-2xl font-bold text-gray-900 dark:text-white'>
                  {stats.total}
                </div>
                <div className='text-sm text-gray-600 dark:text-gray-400'>
                  总源数
                </div>
              </div>
              <div className='text-center'>
                <div className='text-2xl font-bold text-green-600'>
                  {stats.success}
                </div>
                <div className='text-sm text-gray-600 dark:text-gray-400'>
                  成功
                </div>
              </div>
              <div className='text-center'>
                <div className='text-2xl font-bold text-red-600'>
                  {stats.error}
                </div>
                <div className='text-sm text-gray-600 dark:text-gray-400'>
                  失败
                </div>
              </div>
              <div className='text-center'>
                <div className='text-2xl font-bold text-yellow-600'>
                  {stats.timeout}
                </div>
                <div className='text-sm text-gray-600 dark:text-gray-400'>
                  超时
                </div>
              </div>
              <div className='text-center'>
                <div className='text-2xl font-bold text-blue-600'>
                  {stats.testing}
                </div>
                <div className='text-sm text-gray-600 dark:text-gray-400'>
                  测试中
                </div>
              </div>
            </div>
          </div>

          {/* 视频测试统计 */}
          {(stats.videoTested > 0 || isAutoTestingVideos) && (
            <div className='pt-4 border-t border-gray-200 dark:border-gray-700'>
              <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
                视频测试 {isAutoTestingVideos && '(进行中)'}
                {stats.autoTested > 0 &&
                  !isAutoTestingVideos &&
                  `(含自动测试 ${stats.autoTested} 个)`}
              </h4>
              <div className='grid grid-cols-3 sm:grid-cols-3 gap-3 sm:gap-4'>
                <div className='text-center'>
                  <div className='text-xl font-bold text-purple-600'>
                    {isAutoTestingVideos ? (
                      <div className='flex items-center justify-center gap-2'>
                        <ArrowPathIcon className='w-5 h-5 animate-spin' />
                        <span>测试中</span>
                      </div>
                    ) : (
                      stats.videoTested
                    )}
                  </div>
                  <div className='text-sm text-gray-600 dark:text-gray-400'>
                    {isAutoTestingVideos ? '正在测试' : '已测试'}
                  </div>
                </div>
                <div className='text-center'>
                  <div className='text-xl font-bold text-green-600'>
                    {stats.videoSuccess}
                  </div>
                  <div className='text-sm text-gray-600 dark:text-gray-400'>
                    可播放
                  </div>
                </div>
                <div className='text-center'>
                  <div className='text-xl font-bold text-red-600'>
                    {stats.videoError}
                  </div>
                  <div className='text-sm text-gray-600 dark:text-gray-400'>
                    播放异常
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 详细统计 */}
          <div className='mt-3 sm:mt-4 pt-3 sm:pt-4 border-t border-gray-200 dark:border-gray-700'>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6'>
              <div>
                <h4 className='text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
                  启用源 ({stats.enabledTotal})
                </h4>
                <div className='flex flex-wrap gap-2 sm:gap-4 text-xs sm:text-sm'>
                  <span className='text-green-600'>
                    成功: {stats.enabledSuccess}
                  </span>
                  <span className='text-red-600'>
                    失败: {stats.enabledError}
                  </span>
                  <span className='text-yellow-600'>
                    超时: {stats.enabledTimeout}
                  </span>
                  <span className='text-blue-600'>
                    测试中: {stats.enabledTesting}
                  </span>
                </div>
              </div>
              <div>
                <h4 className='text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
                  禁用源 ({stats.disabledTotal})
                </h4>
                <div className='flex flex-wrap gap-2 sm:gap-4 text-xs sm:text-sm'>
                  <span className='text-green-600'>
                    成功: {stats.disabledSuccess}
                  </span>
                  <span className='text-red-600'>
                    失败: {stats.disabledError}
                  </span>
                  <span className='text-yellow-600'>
                    超时: {stats.disabledTimeout}
                  </span>
                  <span className='text-blue-600'>
                    测试中: {stats.disabledTesting}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 源列表 */}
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
                statusIcon={getStatusIcon(
                  result?.status || 'pending',
                  source.disabled,
                )}
                playStatus={renderPlayStatus(source.key)}
                onViewResults={handleViewResults}
                onOpenPlayTester={handleOpenPlayTester}
                onTestSingle={handleTestSingle}
                onToggleSource={toggleSource}
              />
            );
          })}
        </div>
      </div>

      {/* 结果详情侧边抽屉 */}
      <SourceResultsDrawer
        mounted={mounted}
        show={showResultsModal}
        animating={isDrawerAnimating}
        selectedResults={selectedResults}
        searchKeyword={searchKeyword}
        onClose={handleCloseDrawer}
      />

      {/* 播放检测抽屉 */}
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

      {/* 空状态 */}
      {sources.length === 0 && (
        <div className='text-center py-12'>
          <ExclamationTriangleIcon className='w-12 h-12 text-gray-400 mx-auto mb-4' />
          <p className='text-gray-600 dark:text-gray-400'>正在加载源列表...</p>
        </div>
      )}
    </div>
  );
}
