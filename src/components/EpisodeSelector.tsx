'use client';

import { useRouter } from 'next/navigation';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { SearchResult } from '@/lib/types';
import { buildDefaultUserMenuSettings } from '@/lib/user-menu-settings';

import {
  buildEpisodeProbeCacheKey,
  buildEpisodeSourceKey,
  EpisodeSourceCheckResult,
  EpisodeSourceProbeError,
  isEpisodeProbeResultFresh,
  planEpisodeSourceChecks,
  probePlayableMediaUrl,
  runEpisodeSourceChecks,
} from '@/app/play/utils/episodeSourceCheck';

import { SourceSwitchTab } from './episode-selector/SourceSwitchTab';
import { VirtualGrid } from './VirtualGrid';

interface EpisodeSelectorProps {
  /** 总集数 */
  totalEpisodes: number;
  /** 剧集标题 */
  episodes_titles: string[];
  /** 每页显示多少集，默认 50 */
  episodesPerPage?: number;
  /** 当前选中的集数（1 开始） */
  value?: number;
  /** 用户点击选集后的回调 */
  onChange?: (episodeNumber: number) => void;
  /** 换源相关 */
  onSourceChange?: (source: string, id: string, title: string) => void;
  currentSource?: string;
  currentId?: string;
  videoTitle?: string;
  videoYear?: string;
  availableSources?: SearchResult[];
  onLoadSources?: () => boolean | Promise<boolean>;
  sourceSearchLoading?: boolean;
  sourceSearchError?: string | null;
  /** 正在拉取详情并准备切换的目标源 key（source-id），用于即时反馈与防重复点击 */
  switchingSourceKey?: string | null;
  /** 播放器当前是否处于换源加载阶段 */
  isSourceSwitching?: boolean;
  /** 访客（未登录）禁用换源：隐藏换源 Tab，即使单集也只展示选集 */
  disableSourceSwitch?: boolean;
}

/** 估算文本显示宽度：全角字符按 1，半角字符按 0.6 */
const estimateTextWidth = (text: string): number =>
  Array.from(text).reduce(
    (width, char) => width + (char.charCodeAt(0) > 255 ? 1 : 0.6),
    0,
  );

/**
 * 选集组件，支持分页、自动滚动聚焦当前分页标签，以及换源功能。
 */
const EpisodeSelector: React.FC<EpisodeSelectorProps> = ({
  totalEpisodes,
  episodes_titles,
  episodesPerPage = 50,
  value = 1,
  onChange,
  onSourceChange,
  currentSource,
  currentId,
  videoTitle,
  availableSources = [],
  onLoadSources,
  sourceSearchLoading = false,
  sourceSearchError = null,
  switchingSourceKey = null,
  isSourceSwitching = false,
  disableSourceSwitch = false,
}) => {
  const router = useRouter();
  const pageCount = Math.ceil(totalEpisodes / episodesPerPage);
  const selectedEpisodeIndex = Math.max(value - 1, 0);

  // ==================== 检测结果统一 store ====================
  // 自动测速与"检查当前集"共用一份结果（key: sourceKey::episode-N），
  // TTL 内互相复用，避免对同一地址重复探测下载
  const [probeResults, setProbeResults] = useState<
    Map<string, EpisodeSourceCheckResult>
  >(new Map());
  const probeResultsRef = useRef<Map<string, EpisodeSourceCheckResult>>(
    new Map(),
  );
  useEffect(() => {
    probeResultsRef.current = probeResults;
  }, [probeResults]);

  const [episodeCheckRun, setEpisodeCheckRun] = useState<{
    runId: number;
    status: 'idle' | 'running' | 'cancelling' | 'done' | 'cancelled';
    episodeIndex: number | null;
    total: number;
    completed: number;
    currentSourceKey?: string;
  }>({
    runId: 0,
    status: 'idle',
    episodeIndex: null,
    total: 0,
    completed: 0,
  });

  const episodeCheckAbortRef = useRef<AbortController | null>(null);
  const autoProbeAbortRef = useRef<AbortController | null>(null);
  const episodeCheckRunIdRef = useRef(0);
  const lastEpisodeIndexRef = useRef<number>(value - 1);

  // 使用 ref 来避免闭包问题
  const sourceSearchRequestKeyRef = useRef<string>('');

  // 主要的 tab 状态：'episodes' 或 'sources'
  // 当只有一集时默认展示 "换源"，并隐藏 "选集" 标签（访客禁用换源时始终展示选集）
  const [activeTab, setActiveTab] = useState<'episodes' | 'sources'>(
    totalEpisodes > 1 || disableSourceSwitch ? 'episodes' : 'sources',
  );

  // 当前分页索引（0 开始）
  const initialPage = Math.max(
    0,
    Math.min(Math.floor((value - 1) / episodesPerPage), pageCount - 1),
  );
  const [currentPage, setCurrentPage] = useState<number>(initialPage);

  // 是否倒序显示
  const [descending, setDescending] = useState<boolean>(false);

  // 根据 descending 状态计算实际显示的分页索引
  const displayPage = useMemo(() => {
    if (descending) {
      return pageCount - 1 - currentPage;
    }
    return currentPage;
  }, [currentPage, descending, pageCount]);

  // 当前播放集数变化时，自动跳到其所在分页（不依赖 currentPage，
  // 否则手动切换分页会被立即弹回播放集所在页）
  const pageSyncKey = `${activeTab}:${episodesPerPage}:${pageCount}:${value}`;
  const [prevPageSyncKey, setPrevPageSyncKey] = useState(pageSyncKey);
  if (prevPageSyncKey !== pageSyncKey) {
    setPrevPageSyncKey(pageSyncKey);
    if (activeTab === 'episodes') {
      const newPage = Math.floor((value - 1) / episodesPerPage);
      const validPage = Math.max(0, Math.min(newPage, pageCount - 1));
      setCurrentPage(validPage);
    }
  }

  // 自动探测单个源：与"检查当前集"同一套判定口径（跳过/失败带原因）
  const runAutoProbe = useCallback(
    async (source: SearchResult, signal: AbortSignal) => {
      const sourceKey = buildEpisodeSourceKey(source);
      const episodeIndex = selectedEpisodeIndex;
      const cacheKey = buildEpisodeProbeCacheKey(sourceKey, episodeIndex);

      const writeResult = (
        patch: Omit<
          EpisodeSourceCheckResult,
          'checkedAt' | 'sourceKey' | 'episodeIndex'
        >,
      ) => {
        setProbeResults((prev) =>
          new Map(prev).set(cacheKey, {
            sourceKey,
            episodeIndex,
            ...patch,
            checkedAt: Date.now(),
          }),
        );
      };
      const skip = (message: string) =>
        writeResult({ status: 'skipped', message });

      const episodes = source.episodes || [];
      if (episodes.length === 0) return skip('无播放地址');
      if (episodeIndex >= episodes.length) return skip('无此集');
      const raw = (episodes[episodeIndex] || '').trim();
      if (!raw) return skip('播放地址为空');
      if (raw.startsWith('magnet:')) return skip('磁力链接不支持检测');

      try {
        const metrics = await probePlayableMediaUrl(raw, {
          timeoutMs: 10000,
          signal,
          adFilterType: source.source,
          sourceKey: source.source,
        });
        if (signal.aborted) return;
        writeResult({
          status: 'success',
          url: raw,
          quality: metrics.quality,
          loadSpeed: metrics.loadSpeed,
          pingTimeMs: metrics.pingTimeMs,
          slow: metrics.slow,
          message: metrics.slow ? '速度偏慢' : '可播放',
        });
      } catch (err) {
        // 被手动检查/切集中止时不写入，避免把"已取消"误标为检测失败
        if (signal.aborted) return;
        const isProbeError = err instanceof EpisodeSourceProbeError;
        writeResult({
          status: 'error',
          url: raw,
          message: isProbeError
            ? err.message
            : err instanceof Error
              ? err.message
              : '检测失败',
          details: isProbeError ? err.details : undefined,
        });
      }
    },
    [selectedEpisodeIndex],
  );

  // 读取本地"优选和测速"开关，并响应用户菜单中的实时切换
  const [optimizationEnabled, setOptimizationEnabled] = useState<boolean>(
    () => {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('enableOptimization');
        if (saved !== null) {
          try {
            return Boolean(JSON.parse(saved));
          } catch {
            /* ignore */
          }
        }
      }
      return buildDefaultUserMenuSettings().enableOptimization;
    },
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncOptimization = () => {
      const saved = localStorage.getItem('enableOptimization');
      if (saved === null) {
        setOptimizationEnabled(
          buildDefaultUserMenuSettings().enableOptimization,
        );
        return;
      }
      try {
        setOptimizationEnabled(Boolean(JSON.parse(saved)));
      } catch {
        // ignore invalid storage payload
      }
    };
    window.addEventListener('storage', syncOptimization);
    window.addEventListener('localStorageChanged', syncOptimization);
    return () => {
      window.removeEventListener('storage', syncOptimization);
      window.removeEventListener('localStorageChanged', syncOptimization);
    };
  }, []);

  // 当切换到换源tab并且有源数据时，异步获取视频信息
  // 并发数按网络状况动态调整（与播放源优选同策略），避免与正在播放的视频抢带宽
  useEffect(() => {
    // 每次重跑先中止上一轮在飞探测（切集/换源/关闭tab/手动检查期间都会走到这里）
    if (autoProbeAbortRef.current) {
      try {
        autoProbeAbortRef.current.abort();
      } catch {
        // ignore
      }
      autoProbeAbortRef.current = null;
    }

    const runAutoProbes = async () => {
      if (
        !optimizationEnabled || // 若关闭测速则直接退出
        episodeCheckRun.status === 'running' ||
        episodeCheckRun.status === 'cancelling' ||
        activeTab !== 'sources' ||
        availableSources.length === 0
      )
        return;

      // 筛选出尚未有新鲜结果的播放源（含手动检查写入的结果）
      const pendingSources = availableSources.filter((source) => {
        const sourceKey = buildEpisodeSourceKey(source);
        const cacheKey = buildEpisodeProbeCacheKey(
          sourceKey,
          selectedEpisodeIndex,
        );
        const episodes = source.episodes || [];
        const url = (episodes[selectedEpisodeIndex] || '').trim();
        return !isEpisodeProbeResultFresh(
          probeResultsRef.current.get(cacheKey),
          url,
        );
      });

      if (pendingSources.length === 0) return;

      const controller = new AbortController();
      autoProbeAbortRef.current = controller;

      // 自动探测改为串行队列：正在播放页面上并发探测 2~4 路媒体流会与主播放器抢带宽，
      // 既可能造成当前播放卡顿，也会让各源实测速度偏低失真。
      let cursor = 0;
      while (cursor < pendingSources.length && !controller.signal.aborted) {
        const source = pendingSources[cursor];
        cursor += 1;
        await runAutoProbe(source, controller.signal);
      }

      if (autoProbeAbortRef.current === controller) {
        autoProbeAbortRef.current = null;
      }
    };

    void runAutoProbes();
    // 来源数组整体变化时重新筛选，等长替换也必须触发新来源测速。
  }, [
    activeTab,
    availableSources,
    episodeCheckRun.status,
    optimizationEnabled,
    runAutoProbe,
    selectedEpisodeIndex,
  ]);

  const isEpisodeChecking =
    episodeCheckRun.status === 'running' ||
    episodeCheckRun.status === 'cancelling';

  const cancelEpisodeCheck = useCallback(() => {
    if (!episodeCheckAbortRef.current) return;
    try {
      setEpisodeCheckRun((prev) =>
        prev.status === 'running' ? { ...prev, status: 'cancelling' } : prev,
      );
      episodeCheckAbortRef.current.abort();
    } catch {
      // ignore
    }
  }, []);

  // 🎯 切集时清理检查状态，避免结果误读
  // 注意：这里不能依赖 isEpisodeChecking，否则会在开始检查时触发并立刻取消
  useEffect(() => {
    const episodeIndex = value - 1;
    if (lastEpisodeIndexRef.current === episodeIndex) return;
    lastEpisodeIndexRef.current = episodeIndex;

    // 失效当前 run（防止异步回写污染新集）
    episodeCheckRunIdRef.current += 1;

    // 取消当前检查（若存在）
    if (episodeCheckAbortRef.current) {
      try {
        episodeCheckAbortRef.current.abort();
      } catch {
        // ignore
      }
      episodeCheckAbortRef.current = null;
    }

    // 旧集的在飞自动探测由自动探测 effect 自行中止；
    // 探测结果按集数分 key 存储，无需清空
    setEpisodeCheckRun({
      runId: episodeCheckRunIdRef.current,
      status: 'idle',
      episodeIndex,
      total: 0,
      completed: 0,
      currentSourceKey: undefined,
    });
  }, [value]);

  useEffect(() => {
    return () => {
      episodeCheckRunIdRef.current += 1;
      if (episodeCheckAbortRef.current) {
        try {
          episodeCheckAbortRef.current.abort();
        } catch {
          // ignore
        }
        episodeCheckAbortRef.current = null;
      }
      if (autoProbeAbortRef.current) {
        try {
          autoProbeAbortRef.current.abort();
        } catch {
          // ignore
        }
        autoProbeAbortRef.current = null;
      }
    };
  }, []);

  const startEpisodeCheck = useCallback(
    async (options?: { force?: boolean }) => {
      // 防止重复触发
      if (isEpisodeChecking) return;
      // 重新检查时绕过缓存，强制全量重新探测
      const force = options?.force ?? false;

      // 手动检查串行执行以保证测速准确：先中止在飞的自动测速
      if (autoProbeAbortRef.current) {
        try {
          autoProbeAbortRef.current.abort();
        } catch {
          // ignore
        }
        autoProbeAbortRef.current = null;
      }

      // 新的 runId：用于防止异步回写污染状态
      episodeCheckRunIdRef.current += 1;
      const runId = episodeCheckRunIdRef.current;

      const episodeIndex = value - 1;
      const plan = planEpisodeSourceChecks({
        sources: availableSources,
        episodeIndex,
        currentSource,
        currentId,
      });

      // 初始化运行态
      setEpisodeCheckRun({
        runId,
        status: 'running',
        episodeIndex,
        total: plan.length,
        completed: 0,
        currentSourceKey: undefined,
      });

      const controller = new AbortController();
      episodeCheckAbortRef.current = controller;

      const isFinal = (s: EpisodeSourceCheckResult['status']) =>
        s === 'success' ||
        s === 'error' ||
        s === 'skipped' ||
        s === 'cancelled';

      // 结果与自动测速共用一份 store，不能以"store 里是否已有终态"判断进度
      // （缓存命中的条目本来就是终态），改用本次 run 的已计数集合去重
      const countedKeys = new Set<string>();

      const onUpdate = (next: EpisodeSourceCheckResult) => {
        if (episodeCheckRunIdRef.current !== runId) return;

        const cacheKey = buildEpisodeProbeCacheKey(
          next.sourceKey,
          next.episodeIndex,
        );
        setProbeResults((prev) => new Map(prev).set(cacheKey, next));

        if (isFinal(next.status) && !countedKeys.has(cacheKey)) {
          countedKeys.add(cacheKey);
          setEpisodeCheckRun((run) =>
            run.runId !== runId
              ? run
              : {
                  ...run,
                  completed: Math.min(run.total, run.completed + 1),
                },
          );
        }

        if (next.status === 'checking') {
          setEpisodeCheckRun((run) =>
            run.runId !== runId
              ? run
              : {
                  ...run,
                  currentSourceKey: next.sourceKey,
                },
          );
        }
      };

      try {
        await runEpisodeSourceChecks({
          plan,
          signal: controller.signal,
          resolveUrl: async (item, signal) => {
            if (signal.aborted) {
              return { skippedReason: '已取消' };
            }
            const raw = (item.episodeData || '').trim();
            if (!raw) {
              return { skippedReason: '播放地址为空' };
            }
            if (raw.startsWith('magnet:')) {
              return { skippedReason: '磁力链接不支持检测' };
            }
            return { url: raw };
          },
          probeUrl: async (url, signal, item) =>
            probePlayableMediaUrl(url, {
              timeoutMs: 10000,
              signal,
              adFilterType: item.source.source,
              sourceKey: item.source.source,
            }),
          resolveCache: force
            ? undefined
            : (item) => {
                const cacheKey = buildEpisodeProbeCacheKey(
                  item.sourceKey,
                  item.episodeIndex,
                );
                const cached = probeResultsRef.current.get(cacheKey);
                if (!cached) return null;
                const url = (item.episodeData || '').trim();
                return isEpisodeProbeResultFresh(cached, url) ? cached : null;
              },
          concurrency: 3,
          onUpdate,
        });

        setEpisodeCheckRun((run) =>
          run.runId !== runId
            ? run
            : {
                ...run,
                status: controller.signal.aborted ? 'cancelled' : 'done',
                currentSourceKey: undefined,
              },
        );
      } catch {
        // 理论上 runEpisodeSourceChecks 内部不会抛出，兜底一下
        setEpisodeCheckRun((run) =>
          run.runId !== runId
            ? run
            : {
                ...run,
                status: controller.signal.aborted ? 'cancelled' : 'done',
                currentSourceKey: undefined,
              },
        );
      } finally {
        // 仅清理当前 run 的 controller，避免与新 run 冲突
        if (episodeCheckRunIdRef.current === runId) {
          episodeCheckAbortRef.current = null;
        }
      }
    },
    [availableSources, currentId, currentSource, isEpisodeChecking, value],
  );

  // 换源列表保持稳定展示顺序，不再把每次新选中的源强行顶到第一行（避免点击后列表跳动引发误点）；
  // 「检查当前集」队列仍通过 planEpisodeSourceChecks 优先检测当前源。
  const orderedSources = availableSources;

  // 升序分页标签
  const categoriesAsc = useMemo(() => {
    return Array.from({ length: pageCount }, (_, i) => {
      const start = i * episodesPerPage + 1;
      const end = Math.min(start + episodesPerPage - 1, totalEpisodes);
      return { start, end };
    });
  }, [pageCount, episodesPerPage, totalEpisodes]);

  // 根据 descending 状态决定分页标签的排序和内容
  const categories = useMemo(() => {
    if (descending) {
      // 倒序时，label 也倒序显示
      return [...categoriesAsc]
        .reverse()
        .map(({ start, end }) => `${end}-${start}`);
    }
    return categoriesAsc.map(({ start, end }) => `${start}-${end}`);
  }, [categoriesAsc, descending]);

  // 🔥 修复：当 totalEpisodes 或 disableSourceSwitch 变化时，确保 tab 状态合理
  if (disableSourceSwitch && activeTab === 'sources') {
    setActiveTab('episodes');
  } else if (
    !disableSourceSwitch &&
    totalEpisodes <= 1 &&
    activeTab === 'episodes'
  ) {
    // 如果只有1集且当前在选集tab，自动切换到换源tab
    setActiveTab('sources');
  }

  // 全部集数的显示文本（优先提取「第N集/话」中的数字，否则展示完整标题）
  const displayTexts = useMemo(
    () =>
      Array.from({ length: totalEpisodes }, (_, i) => {
        const title = episodes_titles?.[i];
        if (!title) {
          return String(i + 1);
        }
        const match = title.match(/(?:第)?(\d+)(?:集|话)/);
        if (match) {
          return match[1];
        }
        return title;
      }),
    [episodes_titles, totalEpisodes],
  );

  // 标题过长时减少每行列数：稍长 4 列；超长标题一行一集，避免文字被截断看不全
  const gridColumns = useMemo(() => {
    const maxWidth = displayTexts.reduce(
      (max, text) => Math.max(max, estimateTextWidth(text)),
      0,
    );
    if (maxWidth <= 3.5) return 5;
    if (maxWidth <= 6) return 4;
    return 1;
  }, [displayTexts]);
  const isLongTitle = gridColumns < 5;
  const rowHeight = gridColumns === 1 ? 56 : 72;

  const categoryContainerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // 仅在分页标签容器自身绑定 wheel 监听，避免在 document 注册全局非被动滚轮监听阻塞整页滚动
  useEffect(() => {
    const container = categoryContainerRef.current;
    if (activeTab !== 'episodes' || !container) return;

    const handleCategoryWheel = (e: WheelEvent) => {
      if (container.scrollWidth <= container.clientWidth) return;
      e.preventDefault();
      container.scrollBy({
        left: e.deltaY * 2,
        behavior: 'smooth',
      });
    };

    container.addEventListener('wheel', handleCategoryWheel, {
      passive: false,
    });
    return () => {
      container.removeEventListener('wheel', handleCategoryWheel);
    };
  }, [activeTab, pageCount]);

  // 当分页切换时，将激活的分页标签滚动到视口中间
  useEffect(() => {
    const btn = buttonRefs.current[displayPage];
    const container = categoryContainerRef.current;
    if (btn && container) {
      // 手动计算滚动位置，只滚动分页标签容器
      const containerRect = container.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      const scrollLeft = container.scrollLeft;

      // 计算按钮相对于容器的位置
      const btnLeft = btnRect.left - containerRect.left + scrollLeft;
      const btnWidth = btnRect.width;
      const containerWidth = containerRect.width;

      // 计算目标滚动位置，使按钮居中
      const targetScrollLeft = btnLeft - (containerWidth - btnWidth) / 2;

      // 平滑滚动到目标位置
      container.scrollTo({
        left: targetScrollLeft,
        behavior: 'smooth',
      });
    }
  }, [activeTab, displayPage, pageCount]);

  // 处理选集tab点击
  const handleEpisodeTabClick = useCallback(() => {
    setActiveTab('episodes');
  }, []);

  const requestSourceSearchIfNeeded = useCallback(() => {
    if (!onLoadSources || sourceSearchLoading || availableSources.length > 1) {
      return;
    }

    const requestKey = `${currentSource || ''}+${currentId || ''}+${
      videoTitle || ''
    }`;
    if (sourceSearchRequestKeyRef.current === requestKey) {
      return;
    }

    sourceSearchRequestKeyRef.current = requestKey;
    void Promise.resolve(onLoadSources()).then((started) => {
      if (!started && sourceSearchRequestKeyRef.current === requestKey) {
        sourceSearchRequestKeyRef.current = '';
      }
    });
  }, [
    availableSources.length,
    currentId,
    currentSource,
    onLoadSources,
    sourceSearchLoading,
    videoTitle,
  ]);

  useEffect(() => {
    if (activeTab === 'sources') {
      requestSourceSearchIfNeeded();
    }
  }, [activeTab, requestSourceSearchIfNeeded]);

  // 处理换源tab点击，只在点击时才搜索
  const handleSourceTabClick = useCallback(() => {
    setActiveTab('sources');
    requestSourceSearchIfNeeded();
  }, [requestSourceSearchIfNeeded]);

  const handleCategoryClick = useCallback(
    (index: number) => {
      if (descending) {
        // 在倒序时，需要将显示索引转换为实际索引
        setCurrentPage(pageCount - 1 - index);
      } else {
        setCurrentPage(index);
      }
    },
    [descending, pageCount],
  );

  const handleEpisodeClick = useCallback(
    (episodeNumber: number) => {
      onChange?.(episodeNumber);
    },
    [onChange],
  );

  const handleSourceClick = useCallback(
    (source: SearchResult) => {
      onSourceChange?.(source.source, source.id, source.title);
    },
    [onSourceChange],
  );

  const currentStart = currentPage * episodesPerPage + 1;
  const currentEnd = Math.min(
    currentStart + episodesPerPage - 1,
    totalEpisodes,
  );
  const pageEpisodes = Array.from(
    { length: currentEnd - currentStart + 1 },
    (_, i) => (descending ? currentEnd - i : currentStart + i),
  );

  return (
    <div className='px-4 py-2 md:h-full flex flex-col md:overflow-hidden'>
      {/* 主要的 Tab 切换 - 爱奇艺式文字下划线 */}
      <div
        role='tablist'
        className='flex mb-3 flex-shrink-0 border-b border-gray-200/60 dark:border-white/10'
      >
        {totalEpisodes > 1 && (
          <button
            type='button'
            role='tab'
            aria-selected={activeTab === 'episodes'}
            onClick={handleEpisodeTabClick}
            className={`flex-1 pb-2.5 text-center cursor-pointer text-base font-semibold relative transition-colors duration-200
              ${
                activeTab === 'episodes'
                  ? 'text-gray-900 dark:text-white'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
              }
            `.trim()}
          >
            选集
            {activeTab === 'episodes' && (
              <div className='absolute bottom-0 left-1/2 -translate-x-1/2 w-10 h-0.5 bg-green-400'></div>
            )}
          </button>
        )}
        {!disableSourceSwitch && (
          <button
            type='button'
            role='tab'
            aria-selected={activeTab === 'sources'}
            onClick={handleSourceTabClick}
            className={`flex-1 pb-2.5 text-center cursor-pointer text-base font-semibold relative transition-colors duration-200
            ${
              activeTab === 'sources'
                ? 'text-gray-900 dark:text-white'
                : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            }
          `.trim()}
          >
            换源
            {activeTab === 'sources' && (
              <div className='absolute bottom-0 left-1/2 -translate-x-1/2 w-10 h-0.5 bg-green-400'></div>
            )}
          </button>
        )}
      </div>

      {/* 选集 Tab 内容 */}
      {activeTab === 'episodes' && (
        <div className='flex flex-col md:min-h-0 md:flex-1'>
          {/* 分类标签 */}
          <div className='flex items-center gap-4 mb-4 border-b border-gray-300 dark:border-gray-700 -mx-6 px-6 flex-shrink-0'>
            <div className='flex-1 overflow-x-auto' ref={categoryContainerRef}>
              <div className='flex gap-2 min-w-max'>
                {categories.map((label, idx) => {
                  const isActive = idx === displayPage;
                  return (
                    <button
                      key={label}
                      ref={(el) => {
                        buttonRefs.current[idx] = el;
                      }}
                      onClick={() => handleCategoryClick(idx)}
                      className={`w-20 relative py-2 text-sm font-medium transition-colors whitespace-nowrap flex-shrink-0 text-center 
                        ${
                          isActive
                            ? 'text-green-500 dark:text-green-400'
                            : 'text-gray-700 hover:text-green-600 dark:text-gray-300 dark:hover:text-green-400'
                        }
                      `.trim()}
                    >
                      {label}
                      {isActive && (
                        <div className='absolute bottom-0 left-0 right-0 h-0.5 bg-green-500 dark:bg-green-400' />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
            {/* 向上/向下按钮 */}
            <button
              aria-label={descending ? '正序排列' : '倒序排列'}
              className='flex-shrink-0 w-8 h-8 rounded-md flex items-center justify-center text-gray-700 hover:text-green-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:text-green-400 dark:hover:bg-white/20 transition-colors transform translate-y-[-4px]'
              onClick={() => {
                // 切换集数排序（正序/倒序）
                setDescending((prev) => !prev);
              }}
            >
              <svg
                className='w-4 h-4'
                fill='none'
                stroke='currentColor'
                viewBox='0 0 24 24'
              >
                <path
                  strokeLinecap='round'
                  strokeLinejoin='round'
                  strokeWidth='2'
                  d='M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4'
                />
              </svg>
            </button>
          </div>

          {/* 集数网格 - 虚拟化（超长标题一行一集，悬停浮出全文） */}
          <VirtualGrid
            key={currentPage}
            ariaLabel='剧集列表'
            items={pageEpisodes}
            centerIndex={pageEpisodes.indexOf(value)}
            itemHeight={rowHeight}
            gap={10}
            columns={gridColumns}
            renderItem={(episodeNumber) => {
              const isActive = episodeNumber === value;
              const display =
                displayTexts[episodeNumber - 1] ?? String(episodeNumber);
              return (
                <div
                  key={episodeNumber}
                  className='group relative'
                  style={{ height: rowHeight }}
                >
                  <button
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => handleEpisodeClick(episodeNumber - 1)}
                    style={{
                      fontSize: isLongTitle
                        ? 'clamp(12px, 4cqw, 15px)'
                        : 'clamp(12px, 11cqw - 11px, 20px)',
                    }}
                    className={`h-full w-full flex items-center justify-center px-1 font-bold rounded-xl transition-colors duration-200 border-2 overflow-hidden
                      ${
                        isActive
                          ? 'border-green-400 text-green-600 bg-transparent dark:text-green-400'
                          : 'border-transparent bg-gray-200/70 text-gray-700 hover:bg-gray-300/70 dark:bg-[#292c33] dark:text-gray-100 dark:hover:bg-[#333]'
                      }`.trim()}
                  >
                    <span
                      className={`relative z-10 max-w-full truncate ${
                        display.length > 4 ? 'group-hover:opacity-0' : ''
                      }`}
                    >
                      {display}
                    </span>
                  </button>
                  {/* 悬停浮层：在按钮内展示完整标题 */}
                  {display.length > 4 && (
                    <div className='pointer-events-none absolute inset-x-1 top-1/2 z-20 hidden -translate-y-1/2 items-center justify-center rounded-lg bg-gray-800/95 px-2 py-1 text-center text-xs font-normal leading-snug text-white shadow-lg group-hover:flex'>
                      {display}
                    </div>
                  )}
                </div>
              );
            }}
          />
        </div>
      )}

      {/* 换源 Tab 内容 */}
      {activeTab === 'sources' && (
        <SourceSwitchTab
          value={value}
          selectedEpisodeIndex={selectedEpisodeIndex}
          sourceSearchLoading={sourceSearchLoading}
          sourceSearchError={sourceSearchError}
          availableSources={availableSources}
          orderedSources={orderedSources}
          currentSource={currentSource}
          currentId={currentId}
          switchingSourceKey={switchingSourceKey}
          isSourceSwitching={isSourceSwitching}
          isEpisodeChecking={isEpisodeChecking}
          episodeCheckRun={episodeCheckRun}
          probeResults={probeResults}
          videoTitle={videoTitle}
          onStartEpisodeCheck={startEpisodeCheck}
          onCancelEpisodeCheck={cancelEpisodeCheck}
          onSourceClick={handleSourceClick}
          onSearchFallback={() => {
            if (videoTitle) {
              router.push(`/search?q=${encodeURIComponent(videoTitle)}`);
            }
          }}
        />
      )}
    </div>
  );
};

export default EpisodeSelector;
