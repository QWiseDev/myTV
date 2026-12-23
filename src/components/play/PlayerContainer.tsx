import { Film, MessageSquare, RefreshCw } from 'lucide-react';
import dynamic from 'next/dynamic';
import type { MutableRefObject } from 'react';
import { forwardRef, useEffect, useRef, useState } from 'react';

import AIRecommendButton from '@/components/AIRecommendButton';

import type { ArtPlayerLike } from '@/app/play/utils/danmakuRuntime';
import { extractCleanEpisodeSubtitle } from '@/app/play/utils/episodeSubtitles';
import {
  buildDisplayTitle,
  updatePlayerTitle,
} from '@/app/play/utils/playerSwitch';
import {
  FULLSCREEN_TOP_TITLE_CSS,
  FULLSCREEN_TOP_TITLE_STYLE_ID,
  mountManagedStyle,
} from '@/app/play/utils/playerUiStyles';

const SkipControllerDynamic = dynamic(
  () => import('@/components/SkipController'),
  { ssr: false },
);

interface PlayerContainerProps {
  // 播放器状态
  isVideoLoading?: boolean;
  videoLoadingStage?: string;
  /** 播放器实例版本号：换源重建 Artplayer 实例时递增，驱动子组件重绑事件 */
  playerInstanceId?: number;

  // 跳过设置
  currentSource?: string;
  currentId?: string;
  detailTitle?: string;
  /** 当前集小标题（优先取弹幕服务分集名，其次取采集源 episodes_titles） */
  episodeName?: string;
  episodeIndex: number;
  /** 总集数，用于判断单集电影是否展示「第N集」 */
  totalEpisodes?: number;
  artPlayerRef: MutableRefObject<ArtPlayerLike | null>;
  duration: number;
  isSkipSettingOpen: boolean;
  onSkipSettingChange: (open: boolean) => void;
  onNextEpisode?: () => void;
  /** 是否允许配置保存跳过片段（访客隐藏右上角设置入口，避免触发需登录保存报错） */
  canConfigureSkip?: boolean;

  // 样式和控制
  isEpisodeSelectorCollapsed: boolean;
  onToggleEpisodePanel?: () => void;
  onOpenDanmuModal?: () => void;
  onOpenAiAssistant?: () => void;
}

const PlayerContainer = forwardRef<HTMLDivElement, PlayerContainerProps>(
  (
    {
      isVideoLoading,
      videoLoadingStage,
      playerInstanceId = 0,
      currentSource,
      currentId,
      detailTitle,
      episodeName,
      episodeIndex,
      totalEpisodes,
      artPlayerRef,
      duration,
      isSkipSettingOpen,
      onSkipSettingChange,
      onNextEpisode,
      canConfigureSkip = true,
      isEpisodeSelectorCollapsed,
      onToggleEpisodePanel,
      onOpenDanmuModal,
      onOpenAiAssistant,
    },
    ref,
  ) => {
    // 触屏设备没有悬停，控件常显；鼠标设备按爱奇艺交互：悬停播放器才显示
    const [isCoarsePointer] = useState(
      () =>
        typeof window !== 'undefined' &&
        !!window.matchMedia?.('(pointer: coarse)')?.matches,
    );
    const [isHovered, setIsHovered] = useState(false);
    const isHoveredRef = useRef(isHovered);
    useEffect(() => {
      isHoveredRef.current = isHovered;
    }, [isHovered]);
    const showOverlay = isCoarsePointer || isHovered;
    const isMultiEpisode = (totalEpisodes ?? 2) > 1;
    const cleanSubtitle = extractCleanEpisodeSubtitle(episodeName, {
      videoTitle: detailTitle,
      episodeNumber: episodeIndex + 1,
    });
    const episodeLabel = isMultiEpisode ? `第${episodeIndex + 1}集` : '';

    // 广告免责提示：仅起播/换集后显示 6 秒淡出，避免常驻遮挡画面
    const [showAdNotice, setShowAdNotice] = useState(false);
    useEffect(() => {
      if (!currentSource || !currentId) return;
      setShowAdNotice(true);
      const timer = setTimeout(() => setShowAdNotice(false), 6000);
      return () => clearTimeout(timer);
    }, [currentSource, currentId, episodeIndex]);

    // 仅在视频缓冲超过 6 秒时再温和提示可切换播放源，避免首秒即制造焦虑
    const [showSlowBufferTip, setShowSlowBufferTip] = useState(false);
    useEffect(() => {
      if (!isVideoLoading) {
        setShowSlowBufferTip(false);
        return;
      }
      setShowSlowBufferTip(false);
      const timer = setTimeout(() => setShowSlowBufferTip(true), 6000);
      return () => clearTimeout(timer);
    }, [
      isVideoLoading,
      videoLoadingStage,
      currentSource,
      currentId,
      episodeIndex,
    ]);

    // 悬停变化时立即同步控制栏显隐（无需等 300ms 轮询）
    useEffect(() => {
      if (isCoarsePointer) return;
      const art = artPlayerRef.current as
        | (ArtPlayerLike & {
            controls?: { show: boolean };
            playing?: boolean;
          })
        | null;
      if (art?.controls) {
        art.controls.show = isHovered || !art.playing;
      }
    }, [isHovered, isCoarsePointer, artPlayerRef]);

    // 底部进度条跟随播放/暂停态：按播放器实例生命周期绑定并正确解绑，避免悬停泄漏监听器
    useEffect(() => {
      if (isCoarsePointer) return;
      let attempts = 0;
      let timer: ReturnType<typeof setInterval> | null = null;
      let detach: (() => void) | null = null;

      const attach = () => {
        const art = artPlayerRef.current as
          | (ArtPlayerLike & {
              controls?: { show: boolean };
              playing?: boolean;
              on?: (event: string, cb: () => void) => void;
              off?: (event: string, cb: () => void) => void;
            })
          | null;
        const controls = art?.controls;
        if (!art || !controls) return false;

        controls.show = isHoveredRef.current || !art.playing;

        const onPlay = () => {
          if (!isHoveredRef.current) controls.show = false;
        };
        const onPause = () => {
          controls.show = true;
        };
        art.on?.('video:play', onPlay);
        art.on?.('video:pause', onPause);
        detach = () => {
          art.off?.('video:play', onPlay);
          art.off?.('video:pause', onPause);
        };
        return true;
      };

      if (!attach()) {
        timer = setInterval(() => {
          if (attach() || ++attempts > 20) {
            if (timer) {
              clearInterval(timer);
              timer = null;
            }
          }
        }, 300);
      }

      return () => {
        if (timer) clearInterval(timer);
        detach?.();
      };
    }, [isCoarsePointer, artPlayerRef, playerInstanceId]);

    // 全屏 / 网页全屏模式下在 Artplayer 内部同步渲染顶部标题栏（随控制栏显隐），并同步 art.title
    useEffect(() => {
      if (!detailTitle) return;
      updatePlayerTitle(
        artPlayerRef.current,
        isMultiEpisode
          ? buildDisplayTitle(detailTitle, episodeIndex, cleanSubtitle)
          : cleanSubtitle
            ? `${detailTitle} - ${cleanSubtitle}`
            : detailTitle,
      );
      const unmountStyle = mountManagedStyle(
        FULLSCREEN_TOP_TITLE_STYLE_ID,
        FULLSCREEN_TOP_TITLE_CSS,
      );

      let barEl: HTMLDivElement | null = null;
      let observer: MutationObserver | null = null;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;

      const updateBarContent = (bar: HTMLDivElement) => {
        bar.textContent = '';

        const mainSpan = document.createElement('span');
        mainSpan.className = 'art-top-title-main';
        mainSpan.textContent = detailTitle;
        bar.appendChild(mainSpan);

        if (episodeLabel) {
          const epSpan = document.createElement('span');
          epSpan.className = 'art-top-title-ep';
          epSpan.textContent = episodeLabel;
          bar.appendChild(epSpan);
        }

        if (cleanSubtitle) {
          if (episodeLabel) {
            const sepSpan = document.createElement('span');
            sepSpan.className = 'art-top-title-sep';
            sepSpan.textContent = '·';
            bar.appendChild(sepSpan);
          }
          const subSpan = document.createElement('span');
          subSpan.className = 'art-top-title-sub';
          subSpan.textContent = cleanSubtitle;
          bar.appendChild(subSpan);
        }
      };

      const mountBar = (): boolean => {
        const playerRoot =
          artPlayerRef.current?.template?.$player ||
          (document.querySelector('.art-video-player') as HTMLElement | null);
        if (!playerRoot) return false;

        let existing = Array.from(playerRoot.children).find((node) =>
          node.classList.contains('art-top-title-bar'),
        ) as HTMLDivElement | undefined;
        if (!existing) {
          existing = document.createElement('div');
          existing.className = 'art-top-title-bar';
          playerRoot.appendChild(existing);
        }
        barEl = existing;
        updateBarContent(barEl);
        return true;
      };

      if (!mountBar() && typeof MutationObserver !== 'undefined') {
        observer = new MutationObserver(() => {
          if (mountBar()) {
            observer?.disconnect();
            observer = null;
            if (timeoutId !== null) {
              clearTimeout(timeoutId);
              timeoutId = null;
            }
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        timeoutId = setTimeout(() => {
          observer?.disconnect();
          observer = null;
        }, 6000);
      }

      return () => {
        observer?.disconnect();
        if (timeoutId !== null) clearTimeout(timeoutId);
        barEl?.remove();
        unmountStyle();
      };
    }, [
      detailTitle,
      episodeIndex,
      isMultiEpisode,
      episodeLabel,
      cleanSubtitle,
      artPlayerRef,
      playerInstanceId,
    ]);

    return (
      <div className='transition-all duration-300 ease-in-out h-full'>
        {/* 高度：小屏 16:9 固定 350px，md 起直接撑满导航栏以下的视口（不留底部空档） */}
        <div
          className='relative w-full h-[350px] md:h-full'
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
        >
          {/* 播放器 */}
          <div
            ref={ref}
            className='bg-black w-full h-full overflow-hidden'
          ></div>

          {/* 顶部信息栏：悬停时显示 剧集名称 + 集数 + 每集小标题 + 广告免责提示（爱奇艺式） */}
          {detailTitle && (
            <div
              className={`absolute top-0 left-0 right-0 z-10 flex items-center gap-2 bg-gradient-to-b from-black/70 via-black/35 to-transparent px-3 py-2.5 pr-14 transition-opacity duration-300 pointer-events-none ${
                showOverlay ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <span className='shrink-0 max-w-[42%] text-sm lg:text-base font-semibold text-white/95 truncate drop-shadow'>
                {detailTitle}
              </span>
              {episodeLabel && (
                <span className='shrink-0 text-xs lg:text-sm text-white/80 whitespace-nowrap drop-shadow'>
                  {episodeLabel}
                </span>
              )}
              {cleanSubtitle && (
                <>
                  {episodeLabel && (
                    <span
                      aria-hidden='true'
                      className='shrink-0 text-xs text-white/45'
                    >
                      ·
                    </span>
                  )}
                  <span
                    data-testid='player-episode-subtitle'
                    className='min-w-0 truncate text-xs lg:text-sm text-white/85 drop-shadow'
                  >
                    {cleanSubtitle}
                  </span>
                </>
              )}
              {/* 广告免责提示：聚合源视频流内常嵌第三方广告水印/贴片 */}
              <span className='ml-4 hidden shrink-0 text-[10px] text-white/60 xl:inline'>
                视频内广告均为第三方植入，请勿轻信
              </span>
            </div>
          )}

          {/* 广告免责提示：聚合源视频流内常嵌第三方广告水印/贴片，
              起播与换集时显示 6 秒后淡出，避免常驻遮挡画面 */}
          <div
            className={`pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 transition-opacity duration-700 ${
              showAdNotice ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <span className='inline-block rounded-full bg-black/35 px-2.5 py-1 text-[10px] leading-none text-white/55 backdrop-blur-sm md:text-[11px]'>
              视频内广告均为第三方植入，请勿轻信
            </span>
          </div>

          {/* 控制按钮组 - 播放器内右上角（悬停播放器时显示） */}
          {((canConfigureSkip && currentSource && currentId) ||
            (isEpisodeSelectorCollapsed &&
              (onOpenDanmuModal || onOpenAiAssistant))) && (
            <div
              className={`absolute top-3 right-3 z-10 flex flex-col gap-1.5 transition-opacity duration-300 ${
                showOverlay ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              {canConfigureSkip && currentSource && currentId && (
                /* 跳过设置按钮 */
                <button
                  onClick={() => onSkipSettingChange(true)}
                  className='group relative flex items-center justify-center w-8 h-8 bg-white/15 hover:bg-white/25 backdrop-blur-md rounded-lg border border-white/25 hover:border-white/35 shadow-md hover:shadow-lg transition-all duration-300 transform hover:scale-105 active:scale-95'
                  title='跳过设置'
                  style={{
                    backdropFilter: 'blur(16px) saturate(180%)',
                    WebkitBackdropFilter: 'blur(16px) saturate(180%)',
                  }}
                >
                  <svg
                    className='w-3.5 h-3.5 text-white/90 drop-shadow-sm group-hover:rotate-90 transition-all duration-300'
                    fill='none'
                    stroke='currentColor'
                    viewBox='0 0 24 24'
                  >
                    <path
                      strokeLinecap='round'
                      strokeLinejoin='round'
                      strokeWidth={2.5}
                      d='M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4'
                    />
                  </svg>
                  {/* 悬停时显示文字提示 */}
                  <div className='absolute right-full mr-2 top-1/2 transform -translate-y-1/2 px-2 py-1 bg-gray-900/90 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap pointer-events-none'>
                    跳过设置
                  </div>
                </button>
              )}

              {isEpisodeSelectorCollapsed && onOpenDanmuModal && (
                <button
                  type='button'
                  onClick={onOpenDanmuModal}
                  aria-label='弹幕管理'
                  className='group relative flex items-center justify-center w-8 h-8 bg-white/15 hover:bg-white/25 backdrop-blur-md rounded-lg border border-white/25 hover:border-white/35 shadow-md hover:shadow-lg transition-all duration-300 transform hover:scale-105 active:scale-95'
                  title='弹幕管理'
                  style={{
                    backdropFilter: 'blur(16px) saturate(180%)',
                    WebkitBackdropFilter: 'blur(16px) saturate(180%)',
                  }}
                >
                  <MessageSquare className='w-3.5 h-3.5 text-white/90 drop-shadow-sm' />
                  <div className='absolute right-full mr-2 top-1/2 transform -translate-y-1/2 px-2 py-1 bg-gray-900/90 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap pointer-events-none'>
                    弹幕管理
                  </div>
                </button>
              )}

              {isEpisodeSelectorCollapsed && onOpenAiAssistant && (
                <AIRecommendButton
                  onClick={onOpenAiAssistant}
                  className='h-8 w-8'
                >
                  <div className='absolute right-full mr-2 top-1/2 transform -translate-y-1/2 px-2 py-1 bg-gray-900/90 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap pointer-events-none'>
                    爆米花
                  </div>
                </AIRecommendButton>
              )}
            </div>
          )}

          {/* 选集面板收起把手（爱奇艺式）：贴播放器右边框垂直居中，
              半透明毛玻璃，跟随播放器悬停显隐（与底部进度条一致） */}
          {onToggleEpisodePanel && (
            <button
              onClick={onToggleEpisodePanel}
              title={
                isEpisodeSelectorCollapsed
                  ? '显示选集和换源面板'
                  : '收起选集和换源面板'
              }
              aria-label={
                isEpisodeSelectorCollapsed
                  ? '显示选集和换源面板'
                  : '收起选集和换源面板'
              }
              className={`group absolute right-0 top-1/2 z-20 hidden h-[55px] w-5 -translate-y-1/2 items-center justify-center rounded-l-md border border-r-0 border-white/10 bg-[#292c33]/30 text-white/70 shadow-md shadow-black/20 backdrop-blur-sm transition-all duration-300 hover:bg-[#292c33]/70 hover:text-white active:scale-95 md:flex ${
                showOverlay ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
            >
              <svg
                className={`h-3 w-3 transition-transform duration-300 ${
                  isEpisodeSelectorCollapsed ? 'rotate-180' : 'rotate-0'
                }`}
                fill='none'
                stroke='currentColor'
                strokeWidth={3}
                viewBox='0 0 24 24'
              >
                <path
                  strokeLinecap='round'
                  strokeLinejoin='round'
                  d='M9 18l6-6-6-6'
                />
              </svg>
              {/* 悬停时显示文字提示 */}
              <div className='pointer-events-none absolute right-full top-1/2 mr-2 -translate-y-1/2 whitespace-nowrap rounded bg-gray-900/90 px-2 py-1 text-xs text-white opacity-0 transition-opacity duration-200 group-hover:opacity-100'>
                {isEpisodeSelectorCollapsed ? '显示面板' : '收起面板'}
              </div>
            </button>
          )}

          {/* SkipController 组件（异步拆分出首屏主包，不影响起播后自动跳过） */}
          {currentSource && currentId && detailTitle && (
            <SkipControllerDynamic
              source={currentSource}
              id={currentId}
              title={detailTitle}
              episodeIndex={episodeIndex}
              artPlayerRef={artPlayerRef}
              playerInstanceId={playerInstanceId}
              duration={duration}
              isSettingMode={isSkipSettingOpen}
              onSettingModeChange={onSkipSettingChange}
              onNextEpisode={onNextEpisode}
            />
          )}

          {/* 缓冲 / 换源加载蒙层 */}
          {isVideoLoading && (
            <div
              role='status'
              aria-live='polite'
              className='absolute inset-0 z-[500] flex items-center justify-center overflow-hidden bg-[#0b0d10]/88 backdrop-blur-md transition-opacity duration-300'
            >
              <div
                aria-hidden='true'
                className='pointer-events-none absolute inset-0'
                style={{
                  background:
                    'radial-gradient(58% 54% at 50% 44%, rgba(0, 184, 77, 0.16) 0%, rgba(16, 185, 129, 0.04) 45%, rgba(11, 13, 16, 0) 78%)',
                }}
              />

              <div className='relative z-10 mx-auto flex max-w-md flex-col items-center px-6 text-center'>
                {/* 与 LoadingScreen 统一的光弧圆环 */}
                <div className='relative mb-5 flex h-[68px] w-[68px] items-center justify-center'>
                  <div className='absolute inset-0 rounded-full bg-emerald-500/15 blur-xl' />
                  <div className='absolute inset-0 rounded-full border border-white/10' />
                  <div
                    className='absolute inset-0 animate-spin rounded-full border-2 border-transparent border-r-emerald-400/50 border-t-emerald-400'
                    style={{ animationDuration: '1.1s' }}
                  />
                  <div className='relative flex h-12 w-12 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-emerald-400 backdrop-blur-md'>
                    {videoLoadingStage === 'sourceChanging' ? (
                      <RefreshCw className='h-5 w-5' strokeWidth={1.9} />
                    ) : (
                      <Film className='h-5 w-5' strokeWidth={1.9} />
                    )}
                  </div>
                </div>

                {/* 当前影片与集数上下文 */}
                {detailTitle && (
                  <div className='mb-2 flex max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-0.5 text-[11px] text-white/75'>
                    <span className='truncate max-w-[160px] sm:max-w-[220px]'>
                      {detailTitle}
                    </span>
                    {(episodeLabel || cleanSubtitle) && (
                      <>
                        <span className='text-white/35'>·</span>
                        <span className='truncate max-w-[180px] text-emerald-300/90'>
                          {[episodeLabel, cleanSubtitle]
                            .filter(Boolean)
                            .join(' ')}
                        </span>
                      </>
                    )}
                  </div>
                )}

                {/* 主副提示语 */}
                <p className='text-base font-semibold tracking-tight text-white/95 sm:text-lg'>
                  {videoLoadingStage === 'sourceChanging'
                    ? '正在切换播放线路'
                    : '正在缓冲视频画面'}
                </p>
                <p className='mt-1.5 text-xs leading-relaxed text-white/55 sm:text-[13px]'>
                  {videoLoadingStage === 'sourceChanging'
                    ? '已为您保留当前播放进度，马上继续播放'
                    : '正在连接高速媒体流，首帧即将呈现'}
                </p>

                {/* 慢加载温和提示（缓冲超过 6 秒后淡入） */}
                {showSlowBufferTip && (
                  <p className='mt-4 animate-fadeIn rounded-full border border-amber-400/20 bg-amber-500/10 px-3 py-1 text-[11px] text-amber-200/90'>
                    等待较久？可在右侧「换源」尝试切换其他流畅线路
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  },
);

PlayerContainer.displayName = 'PlayerContainer';

export default PlayerContainer;
