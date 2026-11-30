'use client';

import { MessageSquare, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import { ComponentProps, RefObject, useState } from 'react';

import { SearchResult } from '@/lib/types';

import DanmakuPanel from '@/components/play/DanmakuPanel';
import EpisodePanel from '@/components/play/EpisodePanel';
import PlayerContainer from '@/components/play/PlayerContainer';
import type VideoDetailsPanelComponent from '@/components/play/VideoDetailsPanel';

const VideoDetailsPanelDynamic = dynamic(
  () => import('@/components/play/VideoDetailsPanel'),
  { ssr: false },
);

type PlayerContainerBaseProps = Omit<
  ComponentProps<typeof PlayerContainer>,
  'isEpisodeSelectorCollapsed'
>;

interface EpisodePanelConfig {
  detail: SearchResult | null;
  currentEpisodeIndex: number;
  totalEpisodes: number;
  onEpisodeChange: (episodeNumber: number) => void;
  onSourceChange?: (
    newSource: string,
    newId: string,
    newTitle: string,
  ) => void | Promise<void>;
  currentSource?: string;
  currentId?: string;
  videoTitle?: string;
  availableSources?: SearchResult[];
  onLoadSources?: () => boolean | Promise<boolean>;
  sourceSearchLoading?: boolean;
  sourceSearchError?: string | null;
  /** 正在拉取详情并准备切换的目标源 key（source-id） */
  switchingSourceKey?: string | null;
  /** 播放器当前是否处于换源加载阶段 */
  isSourceSwitching?: boolean;
  /** 访客（未登录）禁用换源 */
  disableSourceSwitch?: boolean;
}

interface PlayerAndEpisodeSectionProps {
  playerProps: PlayerContainerBaseProps;
  episodePanelProps: EpisodePanelConfig;
  playerRef: RefObject<HTMLDivElement>;
  /** 「详情」覆盖面板内容：视频信息 + 收藏 + 网盘（原播放器下方区块） */
  infoProps: ComponentProps<typeof VideoDetailsPanelComponent>;
  /** 「详情」覆盖面板内容：弹幕管理 */
  danmakuProps: Omit<ComponentProps<typeof DanmakuPanel>, 'key'>;
  /** 首次打开「详情」覆盖面板时的回调（用于按需立刻触发豆瓣/Bangumi详情加载） */
  onOpenInfoOverlay?: () => void;
}

/**
 * 负责渲染播放器区域与右侧信息面板（爱奇艺式锁视口布局）：
 * 面板顶部常显片名与信息行，「详情 >」展开详情覆盖面板，页面本身不滚动。
 */
export default function PlayerAndEpisodeSection({
  playerProps,
  episodePanelProps,
  playerRef,
  infoProps,
  danmakuProps,
  onOpenInfoOverlay,
}: PlayerAndEpisodeSectionProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [showInfoOverlay, setShowInfoOverlay] = useState(false);
  const [hasOpenedInfo, setHasOpenedInfo] = useState(false);
  const [showDanmuModal, setShowDanmuModal] = useState(false);

  return (
    <div className='space-y-4 md:h-full flex flex-col'>
      <div
        className={`grid gap-4 md:flex-1 md:min-h-0 transition-all duration-300 ease-in-out lg:gap-0 ${
          isCollapsed
            ? 'grid-cols-1'
            : 'grid-cols-1 md:grid-cols-4 xl:grid-cols-[minmax(0,1fr)_340px]'
        }`}
      >
        {/* xl 起右侧面板固定 340px（对齐爱奇艺剧场模式），播放器拿到剩余全部宽度 */}
        <div className='min-w-0 md:col-span-3 xl:col-span-1'>
          <PlayerContainer
            ref={playerRef}
            {...playerProps}
            isEpisodeSelectorCollapsed={isCollapsed}
            onToggleEpisodePanel={() => setIsCollapsed(!isCollapsed)}
            onOpenDanmuModal={() => setShowDanmuModal(true)}
          />
        </div>

        {!isCollapsed && (
          <div className='md:col-span-1 flex flex-col md:h-full md:min-h-0 overflow-x-clip md:overflow-hidden relative bg-gray-50 dark:bg-[#111214]'>
            {/* 常态：片名 + 信息行 + 选集 */}
            <div className='md:flex-1 md:min-h-0 flex flex-col'>
              {/* 片名 + 详情入口 */}
              <div className='px-4 pt-4 pb-1 flex-shrink-0'>
                <div className='flex items-center justify-between gap-2'>
                  <h2 className='text-xl font-bold text-gray-900 dark:text-gray-100 truncate'>
                    {infoProps.videoTitle}
                  </h2>
                  <div className='flex flex-shrink-0 items-center gap-3 whitespace-nowrap'>
                    <button
                      onClick={() => setShowDanmuModal(true)}
                      className='flex items-center gap-1 text-xs text-gray-400 transition-colors hover:text-green-500'
                      aria-label='打开弹幕管理'
                    >
                      <MessageSquare size={14} />
                      弹幕
                    </button>
                    <button
                      onClick={() => {
                        setHasOpenedInfo(true);
                        setShowInfoOverlay(true);
                        onOpenInfoOverlay?.();
                      }}
                      className='text-xs text-gray-500 transition-colors hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                    >
                      详情 &gt;
                    </button>
                  </div>
                </div>
                <div className='mt-1 text-xs text-gray-500 dark:text-gray-400 truncate'>
                  {infoProps.videoYear}
                  {infoProps.detail?.class
                    ? ` | ${infoProps.detail.class}`
                    : ''}
                </div>
              </div>

              {/* 选集（选集/换源，桌面端内部滚动、移动端跟随整页流式滚动） */}
              <div className='md:flex-1 md:min-h-0 flex flex-col'>
                <EpisodePanel
                  {...episodePanelProps}
                  isCollapsed={isCollapsed}
                />
              </div>
            </div>

            {/* 详情覆盖面板（点击「详情 >」展开，× 关闭；首次展开后再挂载详情与短评，避免首屏额外请求） */}
            <div
              className={`fixed inset-x-0 top-[calc(4rem+env(safe-area-inset-top))] bottom-0 z-40 bg-white dark:bg-[#111214] transition-transform duration-300 ease-out md:absolute md:inset-0 md:z-30 ${
                showInfoOverlay
                  ? 'translate-x-0'
                  : 'translate-x-full pointer-events-none'
              }`}
              aria-hidden={!showInfoOverlay}
            >
              <div className='flex items-center justify-between px-4 py-3 border-b border-gray-200/50 dark:border-gray-700/60 flex-shrink-0'>
                <h3 className='text-base font-semibold text-gray-900 dark:text-gray-100'>
                  详情
                </h3>
                <button
                  onClick={() => setShowInfoOverlay(false)}
                  className='w-8 h-8 flex items-center justify-center text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors'
                  aria-label='关闭详情'
                >
                  <svg
                    className='w-5 h-5'
                    fill='none'
                    stroke='currentColor'
                    viewBox='0 0 24 24'
                  >
                    <path
                      strokeLinecap='round'
                      strokeLinejoin='round'
                      strokeWidth={2}
                      d='M6 18L18 6M6 6l12 12'
                    />
                  </svg>
                </button>
              </div>
              <div className='absolute inset-0 top-[52px] overflow-y-auto p-3 pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-3'>
                {hasOpenedInfo && <VideoDetailsPanelDynamic {...infoProps} />}
              </div>
            </div>
          </div>
        )}

        {/* 弹幕管理弹窗 */}
        {showDanmuModal && (
          <div className='fixed inset-0 z-50 flex items-center justify-center'>
            <div
              className='absolute inset-0 bg-black bg-opacity-50 backdrop-blur-sm'
              onClick={() => setShowDanmuModal(false)}
            />
            <div className='relative w-full max-w-2xl mx-4 max-h-[85vh] overflow-y-auto rounded-xl bg-white shadow-2xl dark:bg-[#111214]'>
              <button
                onClick={() => setShowDanmuModal(false)}
                className='absolute top-2 right-2 z-10 flex h-7 w-7 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-200'
                aria-label='关闭弹幕管理'
              >
                <X size={16} />
              </button>
              <div className='p-3 pt-2'>
                <DanmakuPanel
                  key={`${danmakuProps.mediaKey}-${danmakuProps.episodeIndex}`}
                  {...danmakuProps}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
