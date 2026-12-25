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

import {
  buildEpisodePageLabels,
  buildPageEpisodes,
  computeEpisodeGridLayout,
  formatEpisodeDisplayTexts,
} from './episode-selector/episodeDisplayUtils';
import { EpisodeListTab } from './episode-selector/EpisodeListTab';
import { SourceSwitchTab } from './episode-selector/SourceSwitchTab';
import { useEpisodeSourceProbe } from './episode-selector/useEpisodeSourceProbe';

export interface EpisodeSelectorProps {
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

  const displayPage = useMemo(
    () => (descending ? pageCount - 1 - currentPage : currentPage),
    [currentPage, descending, pageCount],
  );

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

  // 当 totalEpisodes 或 disableSourceSwitch 变化时，确保 tab 状态合理
  if (disableSourceSwitch && activeTab === 'sources') {
    setActiveTab('episodes');
  } else if (
    !disableSourceSwitch &&
    totalEpisodes <= 1 &&
    activeTab === 'episodes'
  ) {
    setActiveTab('sources');
  }

  const {
    probeResults,
    episodeCheckRun,
    isEpisodeChecking,
    startEpisodeCheck,
    cancelEpisodeCheck,
  } = useEpisodeSourceProbe({
    activeTab,
    availableSources,
    value,
    selectedEpisodeIndex,
    currentSource,
    currentId,
  });

  // 换源列表保持稳定展示顺序，避免点击后列表跳动引发误点
  const orderedSources = availableSources;

  const categories = useMemo(
    () =>
      buildEpisodePageLabels(
        pageCount,
        episodesPerPage,
        totalEpisodes,
        descending,
      ),
    [pageCount, episodesPerPage, totalEpisodes, descending],
  );

  const displayTexts = useMemo(
    () => formatEpisodeDisplayTexts(episodes_titles, totalEpisodes),
    [episodes_titles, totalEpisodes],
  );

  const { gridColumns, isLongTitle, rowHeight } = useMemo(
    () => computeEpisodeGridLayout(displayTexts),
    [displayTexts],
  );

  const pageEpisodes = useMemo(
    () =>
      buildPageEpisodes(
        currentPage,
        episodesPerPage,
        totalEpisodes,
        descending,
      ),
    [currentPage, episodesPerPage, totalEpisodes, descending],
  );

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
    void Promise.resolve()
      .then(() => onLoadSources())
      .then((started) => {
        if (!started && sourceSearchRequestKeyRef.current === requestKey) {
          sourceSearchRequestKeyRef.current = '';
        }
      })
      .catch(() => {
        if (sourceSearchRequestKeyRef.current === requestKey) {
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

  const handleSourceTabClick = useCallback(() => {
    setActiveTab('sources');
    requestSourceSearchIfNeeded();
  }, [requestSourceSearchIfNeeded]);

  const handleCategoryClick = useCallback(
    (index: number) => {
      setCurrentPage(descending ? pageCount - 1 - index : index);
    },
    [descending, pageCount],
  );

  const handleToggleDescending = useCallback(() => {
    setDescending((prev) => !prev);
  }, []);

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
        <EpisodeListTab
          active={activeTab === 'episodes'}
          categories={categories}
          displayPage={displayPage}
          pageCount={pageCount}
          currentPage={currentPage}
          descending={descending}
          pageEpisodes={pageEpisodes}
          value={value}
          displayTexts={displayTexts}
          gridColumns={gridColumns}
          isLongTitle={isLongTitle}
          rowHeight={rowHeight}
          onCategoryClick={handleCategoryClick}
          onToggleDescending={handleToggleDescending}
          onEpisodeClick={handleEpisodeClick}
        />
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
