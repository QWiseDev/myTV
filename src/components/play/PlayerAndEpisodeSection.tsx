'use client';

import { MessageSquare, Sparkles, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import {
  ComponentProps,
  RefObject,
  useCallback,
  useEffect,
  useState,
} from 'react';

import { SearchResult } from '@/lib/types';
import type { PlayPageAiContextSource } from '@/hooks/usePlayPageAiTools';

import DanmakuPanel from '@/components/play/DanmakuPanel';
import EpisodePanel from '@/components/play/EpisodePanel';
import PlayerContainer from '@/components/play/PlayerContainer';
import type VideoDetailsPanelComponent from '@/components/play/VideoDetailsPanel';

const VideoDetailsPanelDynamic = dynamic(
  () => import('@/components/play/VideoDetailsPanel'),
  { ssr: false },
);

const PlayAiAssistantPanelDynamic = dynamic(
  () => import('@/components/play/PlayAiAssistantPanel'),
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

interface PlayAiAssistantConfig {
  enabled: boolean;
  contextSource: PlayPageAiContextSource;
}

interface PlayerAndEpisodeSectionProps {
  playerProps: PlayerContainerBaseProps;
  episodePanelProps: EpisodePanelConfig;
  playerRef: RefObject<HTMLDivElement>;
  /** 「详情」覆盖面板内容：视频信息 + 收藏 + 网盘（原播放器下方区块） */
  infoProps: ComponentProps<typeof VideoDetailsPanelComponent>;
  /** 「详情」覆盖面板内容：弹幕管理 */
  danmakuProps: Omit<ComponentProps<typeof DanmakuPanel>, 'key'>;
  /** 播放页 AI 观影助手配置（含实时播放上下文与前端工具） */
  aiAssistantProps?: PlayAiAssistantConfig;
  /** 首次打开「详情」覆盖面板时的回调（用于按需立刻触发豆瓣/Bangumi详情加载） */
  onOpenInfoOverlay?: () => void;
}

const AI_GUIDE_SEEN_KEY = 'play_ai_assistant_guide_seen_v1';
const AI_GUIDE_SHOW_DELAY_MS = 800;
const AI_GUIDE_AUTO_HIDE_MS = 8000;

function readAiGuideSeen(): boolean {
  try {
    return localStorage.getItem(AI_GUIDE_SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

function markAiGuideSeen() {
  try {
    localStorage.setItem(AI_GUIDE_SEEN_KEY, '1');
  } catch {
    /* 隐私模式或存储不可用时忽略 */
  }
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
  aiAssistantProps,
  onOpenInfoOverlay,
}: PlayerAndEpisodeSectionProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [showInfoOverlay, setShowInfoOverlay] = useState(false);
  const [hasOpenedInfo, setHasOpenedInfo] = useState(false);
  const [showAiOverlay, setShowAiOverlay] = useState(false);
  const [hasOpenedAi, setHasOpenedAi] = useState(false);
  const [showAiGuide, setShowAiGuide] = useState(false);
  const [showDanmuModal, setShowDanmuModal] = useState(false);

  const aiEnabled = Boolean(aiAssistantProps?.enabled);

  const dismissAiGuide = useCallback(() => {
    setShowAiGuide(false);
    markAiGuideSeen();
  }, []);

  // 首次进入播放页时轻量提示 AI 入口：无遮罩、不遮挡播放器，8 秒后自动收起并记录不再重复打扰
  useEffect(() => {
    if (!aiEnabled || isCollapsed || showAiOverlay || showInfoOverlay) {
      return undefined;
    }
    if (readAiGuideSeen()) return undefined;

    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const showTimer = setTimeout(() => {
      setShowAiGuide(true);
      hideTimer = setTimeout(() => {
        setShowAiGuide(false);
        markAiGuideSeen();
      }, AI_GUIDE_AUTO_HIDE_MS);
    }, AI_GUIDE_SHOW_DELAY_MS);

    return () => {
      clearTimeout(showTimer);
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, [aiEnabled, isCollapsed, showAiOverlay, showInfoOverlay]);

  const openAiAssistant = () => {
    if (!aiEnabled) return;
    dismissAiGuide();
    setIsCollapsed(false);
    setShowInfoOverlay(false);
    setHasOpenedAi(true);
    setShowAiOverlay(true);
  };

  const aiExpanded = aiEnabled && showAiOverlay;

  return (
    <div className='space-y-4 md:h-full flex flex-col'>
      <div
        className={`grid gap-4 md:flex-1 md:min-h-0 transition-all duration-300 ease-in-out lg:gap-0 ${
          isCollapsed
            ? 'grid-cols-1'
            : aiExpanded
              ? 'grid-cols-1 md:grid-cols-4 lg:grid-cols-[minmax(0,1fr)_420px] xl:grid-cols-[minmax(0,1fr)_460px] 2xl:grid-cols-[minmax(0,1fr)_500px]'
              : 'grid-cols-1 md:grid-cols-4 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_400px]'
        }`}
      >
        {/* 常态右侧面板保持紧凑（360~400px），打开 AI 观影助手时自动展宽（420~500px）便于阅读对话与表格 */}
        <div className='min-w-0 md:col-span-3 lg:col-span-1'>
          <PlayerContainer
            ref={playerRef}
            {...playerProps}
            isEpisodeSelectorCollapsed={isCollapsed}
            onToggleEpisodePanel={() => setIsCollapsed(!isCollapsed)}
            onOpenDanmuModal={() => setShowDanmuModal(true)}
            onOpenAiAssistant={aiEnabled ? openAiAssistant : undefined}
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
                  <div className='relative flex flex-shrink-0 items-center gap-2.5 whitespace-nowrap'>
                    {aiEnabled && (
                      <div className='relative'>
                        <button
                          type='button'
                          onClick={openAiAssistant}
                          className={`relative flex items-center gap-1 rounded-md bg-[#00b84d]/10 px-2 py-1 text-xs font-medium text-[#009940] transition-all hover:bg-[#00b84d]/20 dark:bg-[#00b84d]/15 dark:text-[#57e07a] dark:hover:bg-[#00b84d]/25 ${
                            showAiGuide
                              ? 'ring-2 ring-[#00b84d]/50 dark:ring-[#57e07a]/50'
                              : ''
                          }`}
                          aria-label='打开 AI 观影助手'
                          title='AI 观影助手（读取播放信息 + 豆瓣/TMDB + 联网搜索）'
                        >
                          <Sparkles size={13} />
                          AI
                          {showAiGuide && (
                            <span
                              aria-hidden='true'
                              className='absolute -right-0.5 -top-0.5 flex h-2 w-2'
                            >
                              <span className='motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-[#00b84d] opacity-75 dark:bg-[#57e07a]' />
                              <span className='relative inline-flex h-2 w-2 rounded-full bg-[#00b84d] dark:bg-[#57e07a]' />
                            </span>
                          )}
                        </button>
                        {showAiGuide && (
                          <span
                            aria-hidden='true'
                            className='pointer-events-none absolute left-1/2 top-full z-[21] mt-1 h-2 w-2 -translate-x-1/2 rotate-45 border-l border-t border-[#00b84d]/35 bg-white dark:border-[#57e07a]/35 dark:bg-[#1c1f26]'
                          />
                        )}
                      </div>
                    )}
                    <button
                      onClick={() => {
                        if (showAiGuide) dismissAiGuide();
                        setShowDanmuModal(true);
                      }}
                      className='flex items-center gap-1 text-xs text-gray-400 transition-colors hover:text-green-500'
                      aria-label='打开弹幕管理'
                    >
                      <MessageSquare size={14} />
                      弹幕
                    </button>
                    <button
                      onClick={() => {
                        if (showAiGuide) dismissAiGuide();
                        setShowAiOverlay(false);
                        setHasOpenedInfo(true);
                        setShowInfoOverlay(true);
                        onOpenInfoOverlay?.();
                      }}
                      className='text-xs text-gray-500 transition-colors hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                    >
                      详情 &gt;
                    </button>

                    {/* AI 观影助手轻指引气泡（不阻塞点击与播放） */}
                    {aiEnabled && showAiGuide && (
                      <div
                        role='status'
                        className='absolute right-0 top-full z-20 mt-2 w-[232px] whitespace-normal rounded-xl border border-[#00b84d]/35 bg-white/95 p-3 shadow-lg backdrop-blur-md dark:border-[#57e07a]/35 dark:bg-[#1c1f26]/95'
                      >
                        <div className='flex items-start justify-between gap-2'>
                          <div className='flex items-center gap-1.5 text-xs font-semibold text-gray-900 dark:text-gray-100'>
                            <Sparkles className='h-3.5 w-3.5 shrink-0 text-[#00b84d] dark:text-[#57e07a]' />
                            <span>试试 AI 观影助手</span>
                          </div>
                          <button
                            type='button'
                            onClick={dismissAiGuide}
                            className='-mr-1 -mt-1 flex h-5 w-5 items-center justify-center rounded text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-[#2a2e38] dark:hover:text-gray-200'
                            aria-label='关闭 AI 功能指引'
                          >
                            <X size={12} />
                          </button>
                        </div>
                        <p className='mt-1 text-[11px] leading-relaxed text-gray-600 dark:text-gray-300'>
                          支持实时读取当前剧集与进度，查豆瓣口碑、分集简介及联网资料。
                        </p>
                        <div className='mt-2 flex items-center justify-end gap-2'>
                          <button
                            type='button'
                            onClick={dismissAiGuide}
                            className='text-[11px] text-gray-400 transition-colors hover:text-gray-600 dark:hover:text-gray-200'
                          >
                            知道了
                          </button>
                          <button
                            type='button'
                            onClick={openAiAssistant}
                            className='rounded-md bg-[#00b84d] px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[#009940] dark:bg-[#00d157] dark:text-[#111214] dark:hover:bg-[#57e07a]'
                          >
                            试试看
                          </button>
                        </div>
                      </div>
                    )}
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

            {/* AI 观影助手覆盖面板（点击「AI」展开，按需挂载并保活对话） */}
            {aiEnabled && aiAssistantProps && (
              <div
                className={`fixed inset-x-0 top-[calc(4rem+env(safe-area-inset-top))] bottom-0 z-40 bg-white dark:bg-[#111214] transition-transform duration-300 ease-out md:absolute md:inset-0 md:z-30 ${
                  showAiOverlay
                    ? 'translate-x-0'
                    : 'translate-x-full pointer-events-none'
                }`}
                aria-hidden={!showAiOverlay}
              >
                {hasOpenedAi && (
                  <PlayAiAssistantPanelDynamic
                    contextSource={aiAssistantProps.contextSource}
                    onClose={() => setShowAiOverlay(false)}
                  />
                )}
              </div>
            )}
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
