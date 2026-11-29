'use client';

import {
  Check,
  Clapperboard,
  Film,
  Gauge,
  Search,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState } from 'react';

import PageLayout from '@/components/PageLayout';

export interface SpeedTestProgressInfo {
  current: number;
  total: number;
  currentSource: string;
  result?: string;
}

interface LoadingScreenProps {
  loadingStage?: string;
  loadingMessage?: string;
  speedTestProgress?: SpeedTestProgressInfo | null;
  videoTitle?: string;
  videoYear?: string;
  /** 是否自带 PageLayout；在 PlayPageClient 内复用同一顶栏时传 false 避免切换闪烁 */
  withLayout?: boolean;
  /** 访客态透传给 PageLayout，防止顶栏回流 */
  guest?: boolean;
}

interface StagePresentation {
  badge: string;
  defaultTitle: string;
  subtitle: string;
  stepIndex: number;
  progress: number;
}

const STAGE_META: Record<string, StagePresentation> = {
  entering: {
    badge: '即将播放',
    defaultTitle: '正在进入影院',
    subtitle: '正在为您准备播放环境与播放器组件',
    stepIndex: 0,
    progress: 24,
  },
  searching: {
    badge: '检索片源',
    defaultTitle: '正在匹配高清播放线路',
    subtitle: '正在多站点检索可用片源，请稍候片刻',
    stepIndex: 0,
    progress: 34,
  },
  fetching: {
    badge: '读取详情',
    defaultTitle: '正在获取剧集信息',
    subtitle: '即将解析选集列表与高清视频流地址',
    stepIndex: 0,
    progress: 48,
  },
  preferring: {
    badge: '智能优选',
    defaultTitle: '正在优选流畅线路',
    subtitle: '正在检测各线路连通性与响应速度',
    stepIndex: 1,
    progress: 72,
  },
  ready: {
    badge: '准备就绪',
    defaultTitle: '线路已就绪，即将开播',
    subtitle: '正在启动播放器并缓冲首帧画面',
    stepIndex: 2,
    progress: 96,
  },
};

const SLOW_WAIT_THRESHOLD_MS = 4500;
const SKELETON_EPISODE_SLOTS = Array.from({ length: 16 }, (_, idx) => idx);

function normalizeDisplayMessage(
  rawMessage: string | undefined,
  fallback: string,
): string {
  if (!rawMessage) return fallback;
  const cleaned = rawMessage
    .replace(/^(?:\p{Extended_Pictographic}\uFE0F?|\s)+/u, '')
    .trim();
  return cleaned || fallback;
}

function isFailedSpeedResult(result: string | undefined): boolean {
  if (!result) return false;
  return /失败|无有效地址|超时/.test(result);
}

export default function LoadingScreen({
  loadingStage = 'searching',
  loadingMessage,
  speedTestProgress,
  videoTitle,
  videoYear,
  withLayout = true,
  guest = false,
}: LoadingScreenProps) {
  const [isSlowWait, setIsSlowWait] = useState(false);

  useEffect(() => {
    setIsSlowWait(false);
    const timer = window.setTimeout(() => {
      setIsSlowWait(true);
    }, SLOW_WAIT_THRESHOLD_MS);
    return () => window.clearTimeout(timer);
  }, [loadingStage]);

  const stage = STAGE_META[loadingStage] || STAGE_META.searching;
  const headline = normalizeDisplayMessage(loadingMessage, stage.defaultTitle);
  const subtitle =
    isSlowWait && loadingStage !== 'ready'
      ? '当前片源响应稍慢，仍在持续连接中，请耐心稍候…'
      : stage.subtitle;

  const steps = [
    loadingStage === 'fetching' ? '读取剧集' : '匹配片源',
    '优选线路',
    '准备开播',
  ];

  const speedPercent =
    speedTestProgress && speedTestProgress.total > 0
      ? Math.min(
          100,
          Math.round(
            (speedTestProgress.current / speedTestProgress.total) * 100,
          ),
        )
      : null;

  const progressWidth =
    loadingStage === 'preferring' && speedPercent !== null
      ? Math.min(92, Math.round(50 + speedPercent * 0.42))
      : stage.progress;

  const StageIcon =
    loadingStage === 'searching'
      ? Search
      : loadingStage === 'preferring'
        ? Gauge
        : loadingStage === 'ready'
          ? Sparkles
          : loadingStage === 'entering'
            ? Clapperboard
            : Film;

  const content = (
    <div className='px-0 xl:px-6 md:h-full'>
      <div className='mx-auto flex max-w-full flex-col gap-3 pt-2 pb-4 md:h-full'>
        <div className='flex h-full flex-col space-y-4'>
          <div className='grid min-h-0 flex-1 grid-cols-1 gap-4 md:grid-cols-4'>
            {/* 左侧主影院幕布区域：与 PlayerContainer 像素级对齐 */}
            <div className='md:col-span-3'>
              <div className='h-full rounded-xl border border-white/0 dark:border-white/15'>
                <div
                  role='status'
                  aria-live='polite'
                  className='relative flex h-[350px] w-full items-center justify-center overflow-hidden rounded-xl bg-[#0b0d10] shadow-lg md:aspect-video md:h-auto lg:aspect-auto lg:h-full'
                >
                  {/* 影院氛围聚光灯与细网格质感 */}
                  <div
                    aria-hidden='true'
                    className='pointer-events-none absolute inset-0'
                    style={{
                      background:
                        'radial-gradient(62% 58% at 50% 42%, rgba(0, 184, 77, 0.16) 0%, rgba(16, 185, 129, 0.05) 42%, rgba(11, 13, 16, 0) 76%)',
                    }}
                  />
                  <div
                    aria-hidden='true'
                    className='pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/30 to-transparent'
                  />

                  {/* 顶部左上角当前影片标识（有片名时即刻建立上下文） */}
                  {videoTitle && (
                    <div className='pointer-events-none absolute left-4 right-4 top-3.5 flex items-center gap-2 text-left'>
                      <span className='inline-flex h-1.5 w-1.5 flex-shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]' />
                      <span className='truncate text-xs font-medium text-white/80 sm:text-sm'>
                        {videoTitle}
                      </span>
                      {videoYear && (
                        <span className='flex-shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/60'>
                          {videoYear}
                        </span>
                      )}
                    </div>
                  )}

                  {/* 中心精致加载核心 */}
                  <div className='relative z-10 mx-auto flex w-full max-w-md flex-col items-center px-6 text-center'>
                    {/* 精细光弧圆环 + 矢量图标 */}
                    <div className='relative mb-6 flex h-[76px] w-[76px] items-center justify-center'>
                      <div className='absolute inset-0 rounded-full bg-emerald-500/15 blur-xl' />
                      <div className='absolute inset-0 rounded-full border border-white/10' />
                      <div
                        className={`absolute inset-0 rounded-full border-2 border-transparent border-t-emerald-400 border-r-emerald-400/50 ${
                          loadingStage === 'ready'
                            ? 'border-emerald-400/80'
                            : 'animate-spin'
                        }`}
                        style={{ animationDuration: '1.15s' }}
                      />
                      <div className='relative flex h-14 w-14 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-emerald-400 shadow-inner backdrop-blur-md'>
                        <StageIcon className='h-6 w-6' strokeWidth={1.85} />
                      </div>
                    </div>

                    {/* 阶段标签 */}
                    <span className='mb-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium tracking-wide text-emerald-300'>
                      <span className='h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse' />
                      {stage.badge}
                    </span>

                    {/* 主提示语与副文案 */}
                    <h2 className='text-base font-semibold tracking-tight text-white/95 sm:text-lg'>
                      {headline}
                    </h2>
                    <p className='mt-1.5 text-xs leading-relaxed text-white/55 sm:text-[13px]'>
                      {subtitle}
                    </p>

                    {/* 细流光进度条 + 三段式步骤指示 */}
                    <div className='mt-6 w-full max-w-xs'>
                      <div className='relative h-1 w-full overflow-hidden rounded-full bg-white/10'>
                        <div
                          className='relative h-full overflow-hidden rounded-full bg-gradient-to-r from-emerald-500 via-green-400 to-teal-300 transition-all duration-700 ease-out'
                          style={{ width: `${progressWidth}%` }}
                        >
                          <div className='animate-play-shimmer absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/45 to-transparent' />
                        </div>
                      </div>

                      <div className='mt-3 flex items-center justify-between text-[11px]'>
                        {steps.map((label, index) => {
                          const isCompleted = index < stage.stepIndex;
                          const isCurrent = index === stage.stepIndex;
                          return (
                            <div
                              key={label}
                              className={`flex items-center gap-1 transition-colors duration-300 ${
                                isCurrent
                                  ? 'font-medium text-emerald-300'
                                  : isCompleted
                                    ? 'text-white/75'
                                    : 'text-white/30'
                              }`}
                            >
                              <span
                                className={`flex h-3.5 w-3.5 items-center justify-center rounded-full text-[9px] ${
                                  isCompleted
                                    ? 'bg-emerald-500/25 text-emerald-300'
                                    : isCurrent
                                      ? 'border border-emerald-400 bg-emerald-500/20 text-emerald-200'
                                      : 'border border-white/15 bg-white/[0.04]'
                                }`}
                              >
                                {isCompleted ? (
                                  <Check
                                    className='h-2.5 w-2.5'
                                    strokeWidth={3}
                                  />
                                ) : (
                                  index + 1
                                )}
                              </span>
                              <span>{label}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* 优选测速实时进度卡 */}
                    {speedTestProgress && (
                      <div className='mt-5 w-full max-w-xs rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-2.5 text-left backdrop-blur-md'>
                        <div className='flex items-center justify-between gap-2 text-xs'>
                          <span className='truncate font-medium text-white/90'>
                            {speedTestProgress.currentSource}
                          </span>
                          <span className='flex-shrink-0 font-mono text-[11px] tabular-nums text-emerald-300/90'>
                            {speedTestProgress.current}/
                            {speedTestProgress.total}
                          </span>
                        </div>
                        {speedTestProgress.result && (
                          <div className='mt-1.5 flex items-center justify-between gap-2'>
                            <span
                              className={`truncate font-mono text-[11px] ${
                                isFailedSpeedResult(speedTestProgress.result)
                                  ? 'text-amber-300/80'
                                  : 'text-white/60'
                              }`}
                            >
                              {speedTestProgress.result}
                            </span>
                            {speedPercent !== null && (
                              <span className='flex-shrink-0 font-mono text-[10px] tabular-nums text-white/40'>
                                {speedPercent}%
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 右侧选集面板骨架（桌面端显示，与 PlayerAndEpisodeSection 原地对齐，减少 CLS） */}
            <div
              aria-hidden='true'
              className='hidden h-full min-h-0 flex-col overflow-hidden rounded-xl bg-gray-50 p-4 dark:bg-[#111214] md:col-span-1 md:flex'
            >
              <div className='flex-shrink-0 space-y-2 pb-4'>
                {videoTitle ? (
                  <>
                    <div className='truncate text-lg font-bold text-gray-900 dark:text-gray-100'>
                      {videoTitle}
                    </div>
                    <div className='text-xs text-gray-500 dark:text-gray-400'>
                      {videoYear
                        ? `${videoYear} · 正在加载选集`
                        : '正在加载选集…'}
                    </div>
                  </>
                ) : (
                  <>
                    <div className='h-6 w-3/4 animate-pulse rounded-md bg-gray-200 dark:bg-white/10' />
                    <div className='h-3.5 w-1/2 animate-pulse rounded bg-gray-200/80 dark:bg-white/[0.06]' />
                  </>
                )}
              </div>

              {/* 选集 / 换源 Tab 占位 */}
              <div className='mb-4 flex items-center gap-3 border-b border-gray-200/70 pb-2.5 dark:border-white/10'>
                <div className='h-4 w-10 rounded bg-emerald-500/25' />
                <div className='h-4 w-10 rounded bg-gray-200/80 dark:bg-white/[0.07]' />
              </div>

              {/* 选集格子骨架 */}
              <div className='grid grid-cols-4 gap-2 overflow-hidden'>
                {SKELETON_EPISODE_SLOTS.map((slot) => (
                  <div
                    key={slot}
                    className='h-9 animate-pulse rounded-lg bg-gray-200/70 dark:bg-white/[0.05]'
                    style={{ animationDelay: `${(slot % 4) * 120}ms` }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (!withLayout) {
    return content;
  }

  return (
    <PageLayout activePath='/play' fullWidth theater guest={guest}>
      {content}
    </PageLayout>
  );
}
