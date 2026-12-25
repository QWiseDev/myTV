'use client';

import type { Dispatch, SetStateAction } from 'react';
import { useEffect, useRef, useState } from 'react';

import { runWithConcurrency } from '@/lib/concurrency';
import {
  type ApiSite,
  autoTestVideoPlayback,
  getAllApiSites,
  type SourceTestResult,
  testSource,
} from '@/lib/source-test';
import type { PlayTestStatus } from '@/hooks/usePlayTester';

interface UseSourceTestRunnerOptions {
  testResults: Map<string, SourceTestResult>;
  setTestResults: Dispatch<SetStateAction<Map<string, SourceTestResult>>>;
  updatePlayStatus: (
    sourceKey: string,
    patch: Partial<PlayTestStatus> & { status: PlayTestStatus['status'] },
  ) => void;
}

export function useSourceTestRunner({
  testResults,
  setTestResults,
  updatePlayStatus,
}: UseSourceTestRunnerOptions) {
  const [sources, setSources] = useState<ApiSite[]>([]);
  const [searchKeyword, setSearchKeyword] = useState('斗罗大陆');
  const [isTestingAll, setIsTestingAll] = useState(false);
  const [onlyEnabled, setOnlyEnabled] = useState(true);
  const [isAutoTestingVideos, setIsAutoTestingVideos] = useState(false);
  const [autoPlayTest, setAutoPlayTest] = useState(false);

  const isMountedRef = useRef(true);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const testAllRunIdRef = useRef(0);
  const autoTestRunIdRef = useRef(0);
  const singleTestSeqRef = useRef<Map<string, number>>(new Map());
  const togglingKeysRef = useRef<Set<string>>(new Set());
  const isAutoTestingRef = useRef(false);
  const updatePlayStatusRef = useRef(updatePlayStatus);

  useEffect(() => {
    updatePlayStatusRef.current = updatePlayStatus;
  }, [updatePlayStatus]);

  useEffect(() => {
    isMountedRef.current = true;
    const timers = timersRef.current;
    return () => {
      isMountedRef.current = false;
      testAllRunIdRef.current += 1;
      autoTestRunIdRef.current += 1;
      timers.forEach((timerId) => clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const clearScheduledTimers = () => {
    timersRef.current.forEach((timerId) => clearTimeout(timerId));
    timersRef.current.clear();
  };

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

  // 测试单个源（捕获异常并防与全量/更新单源测试竞态覆盖）
  const handleTestSingle = async (sourceKey: string) => {
    if (!searchKeyword.trim()) {
      alert('请输入搜索关键词');
      return;
    }

    const source = sources.find((s) => s.key === sourceKey);
    if (!source) return;

    const allRunId = testAllRunIdRef.current;
    const nextSeq = (singleTestSeqRef.current.get(sourceKey) ?? 0) + 1;
    singleTestSeqRef.current.set(sourceKey, nextSeq);
    const isActiveSingleRun = () =>
      isMountedRef.current &&
      testAllRunIdRef.current === allRunId &&
      singleTestSeqRef.current.get(sourceKey) === nextSeq;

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

    try {
      const result = await testSource(sourceKey, searchKeyword);
      result.sourceName = source.name;
      result.disabled = source.disabled;
      if (!isActiveSingleRun()) return;

      setTestResults((prev) => {
        const next = new Map(prev);
        next.set(sourceKey, result);
        return next;
      });
    } catch (error) {
      if (!isActiveSingleRun()) return;
      const failedResult: SourceTestResult = {
        source: sourceKey,
        sourceName: source.name,
        status: 'error',
        error: error instanceof Error ? error.message : '测试失败',
        results: [],
        disabled: source.disabled,
      };
      setTestResults((prev) => {
        const next = new Map(prev);
        next.set(sourceKey, failedResult);
        return next;
      });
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

    const successfulResults =
      presetResults ??
      Array.from(testResults.entries()).filter(
        ([, result]) =>
          result.status === 'success' && result.results.length > 0,
      );

    if (successfulResults.length === 0) {
      if (showAlert) alert('请先运行搜索测试');
      return;
    }

    const autoRunId = ++autoTestRunIdRef.current;
    const isActiveAutoRun = () =>
      isMountedRef.current && autoTestRunIdRef.current === autoRunId;

    isAutoTestingRef.current = true;
    setIsAutoTestingVideos(true);

    try {
      for (const [sourceKey, result] of successfulResults) {
        if (!isActiveAutoRun()) break;
        try {
          updatePlayStatusRef.current(sourceKey, {
            status: 'testing',
            message: '自动视频测试中...',
          });

          const videoTestResult = await autoTestVideoPlayback(
            sourceKey,
            result.sourceName,
            result.results,
          );
          if (!isActiveAutoRun()) break;

          updatePlayStatusRef.current(sourceKey, {
            status: videoTestResult.success ? 'success' : 'error',
            url: videoTestResult.url,
            message: videoTestResult.message,
            autoTested: true,
          });
        } catch (error) {
          if (!isActiveAutoRun()) break;
          console.error('单个源测试失败:', sourceKey, error);
          updatePlayStatusRef.current(sourceKey, {
            status: 'error',
            message: `自动测试失败: ${error instanceof Error ? error.message : '未知错误'}`,
            autoTested: true,
          });
        }
      }
    } catch (error) {
      console.error('自动视频测试过程中发生错误:', error);
    } finally {
      if (autoTestRunIdRef.current === autoRunId) {
        isAutoTestingRef.current = false;
        if (isMountedRef.current) {
          setIsAutoTestingVideos(false);

          if (showAlert) {
            alert(`自动视频测试完成！共测试 ${successfulResults.length} 个源`);
          }
        }
      }
    }
  };

  // 测试所有源
  const handleTestAll = async () => {
    if (!searchKeyword.trim()) {
      alert('请输入搜索关键词');
      return;
    }

    // 取消上一轮全量测试与挂起/进行中的自动视频测试
    const runId = ++testAllRunIdRef.current;
    autoTestRunIdRef.current += 1;
    clearScheduledTimers();
    isAutoTestingRef.current = false;
    setIsAutoTestingVideos(false);

    const isActiveRun = () =>
      isMountedRef.current && testAllRunIdRef.current === runId;

    setIsTestingAll(true);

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

    await runWithConcurrency(scope, 8, async (source) => {
      if (!isActiveRun()) return;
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

  // 启用/禁用源（防重入并保护卸载后回写）
  const toggleSource = async (source: ApiSite) => {
    if (togglingKeysRef.current.has(source.key)) return;
    togglingKeysRef.current.add(source.key);
    try {
      const action = source.disabled ? 'enable' : 'disable';
      const resp = await fetch('/api/admin/source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, key: source.key }),
      });
      if (!isMountedRef.current) return;
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        if (!isMountedRef.current) return;
        throw new Error(data.error || `操作失败(${resp.status})`);
      }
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
      if (!isMountedRef.current) return;
      alert(e instanceof Error ? e.message || '操作失败' : '操作失败');
    } finally {
      togglingKeysRef.current.delete(source.key);
    }
  };

  return {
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
  };
}
