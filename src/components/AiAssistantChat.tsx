'use client';

import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Film,
  Globe,
  History,
  Info,
  Loader2,
  Play,
  Popcorn,
  Send,
  Square,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';

import type { FrontendAgentTool } from '@/lib/ai-agent/client';
import type {
  AgentChatApiRequest,
  ToolExecutionTrace,
} from '@/lib/ai-agent/types';
import { processImageUrl } from '@/lib/utils';
import { useFrontendAgent } from '@/hooks/useFrontendAgent';

import SimpleMarkdown, {
  isSafeExternalUrl,
} from '@/components/play/SimpleMarkdown';

interface SiteSearchVideoCard {
  title: string;
  year?: string;
  poster?: string;
  actors?: string;
  director?: string;
  desc?: string;
  category?: string;
  sourceName?: string;
  episodesCount?: number;
  remarks?: string;
  rating?: string;
  playPath: string;
}

export interface AiAssistantChatProps {
  tools: FrontendAgentTool[];
  contextHint?: AgentChatApiRequest['contextHint'];
  sessionKey?: string;
  title?: string;
  subtitle: string;
  welcomeContent: ReactNode;
  quickPrompts: string[];
  getQuickReply?: (prompt: string) => string | undefined;
  placeholder: string;
  runningToolText?: string;
  /** 'sidebar'：播放页右侧栏；'modal'：头部宽弹窗 */
  layout?: 'sidebar' | 'modal';
  /** 是否可见（弹窗关闭后再打开时触发滚动到底与桌面端自动聚焦） */
  visible?: boolean;
  onClose: () => void;
  /** 点击站内片源卡片跳转时的回调（例如弹窗自动关闭） */
  onVideoNavigate?: () => void;
}

function formatActorsLabel(raw?: string): string {
  if (!raw) return '';
  return raw
    .split(/[,，、/]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4)
    .join(' / ');
}

function collectMediaEnrichmentMap(
  traces: ToolExecutionTrace[] | undefined,
): Map<string, { rating?: string; actors?: string; intro?: string }> {
  const map = new Map<
    string,
    { rating?: string; actors?: string; intro?: string }
  >();
  if (!traces) return map;

  for (const trace of traces) {
    if (
      trace.name !== 'search_media_info' ||
      trace.status !== 'success' ||
      !trace.result ||
      typeof trace.result !== 'object'
    ) {
      continue;
    }
    const res = trace.result as {
      douban?: {
        title?: string;
        rating?: number | null;
        intro?: string;
        actors?: Array<{ name?: string }>;
      } | null;
      tmdb?: {
        title?: string;
        rating?: number | null;
        overview?: string;
        cast?: Array<{ name?: string }>;
      };
    };

    const title = (res.douban?.title || res.tmdb?.title || '').trim();
    if (!title) continue;

    const ratingNum = res.douban?.rating ?? res.tmdb?.rating;
    const rating =
      typeof ratingNum === 'number' && ratingNum > 0
        ? ratingNum.toFixed(1)
        : undefined;
    const actorsList =
      res.douban?.actors?.map((a) => a.name).filter(Boolean) ||
      res.tmdb?.cast?.map((c) => c.name).filter(Boolean) ||
      [];
    const actors = actorsList.slice(0, 4).join(' / ') || undefined;
    const intro = res.douban?.intro || res.tmdb?.overview || undefined;

    map.set(title, { rating, actors, intro });
  }

  return map;
}

function extractSiteVideoCards(
  traces: ToolExecutionTrace[] | undefined,
): SiteSearchVideoCard[] {
  if (!traces || traces.length === 0) return [];
  const enrichmentMap = collectMediaEnrichmentMap(traces);
  const seen = new Set<string>();
  const cards: SiteSearchVideoCard[] = [];

  for (const trace of traces) {
    if (
      trace.name !== 'search_site_videos' ||
      trace.status !== 'success' ||
      !trace.result ||
      typeof trace.result !== 'object'
    ) {
      continue;
    }
    const results = (trace.result as { results?: unknown }).results;
    if (!Array.isArray(results)) continue;

    for (const item of results) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const playPath =
        typeof record.playPath === 'string' ? record.playPath : '';
      const title = typeof record.title === 'string' ? record.title : '';
      if (!playPath.startsWith('/play?') || !title || seen.has(playPath)) {
        continue;
      }
      seen.add(playPath);

      const enriched = enrichmentMap.get(title.trim());
      const rawActors =
        typeof record.actors === 'string' && record.actors.trim()
          ? formatActorsLabel(record.actors)
          : enriched?.actors;
      const rawDesc =
        typeof record.desc === 'string' && record.desc.trim()
          ? record.desc.trim()
          : enriched?.intro;

      cards.push({
        title,
        year:
          typeof record.year === 'string' && record.year !== 'unknown'
            ? record.year
            : undefined,
        poster:
          typeof record.poster === 'string' && record.poster.trim()
            ? record.poster.trim()
            : undefined,
        actors: rawActors,
        director:
          typeof record.director === 'string' && record.director.trim()
            ? record.director.trim()
            : undefined,
        desc: rawDesc,
        category:
          typeof record.category === 'string' && record.category.trim()
            ? record.category.trim()
            : undefined,
        sourceName:
          typeof record.sourceName === 'string' ? record.sourceName : undefined,
        episodesCount:
          typeof record.episodesCount === 'number'
            ? record.episodesCount
            : undefined,
        remarks:
          typeof record.remarks === 'string' ? record.remarks : undefined,
        rating: enriched?.rating,
        playPath,
      });
    }
  }

  return cards.slice(0, 6);
}

function SiteVideoMiniCard({
  video,
  onNavigate,
}: {
  video: SiteSearchVideoCard;
  onNavigate?: () => void;
}) {
  const [posterFailed, setPosterFailed] = useState(false);
  const posterUrl =
    video.poster && !posterFailed ? processImageUrl(video.poster) : '';

  const metaParts: string[] = [];
  if (video.year) metaParts.push(video.year);
  if (video.category) {
    metaParts.push(video.category.split(/[,，/\s]+/)[0]);
  }
  if (video.remarks) {
    metaParts.push(video.remarks);
  } else if (video.episodesCount && video.episodesCount > 1) {
    metaParts.push(`共${video.episodesCount}集`);
  }

  return (
    <Link
      href={video.playPath}
      prefetch={false}
      onClick={onNavigate}
      className='group flex items-stretch gap-2.5 rounded-lg border border-gray-200/80 bg-white p-2 transition-all hover:border-[#00b84d]/60 hover:shadow-sm dark:border-[#2e323b] dark:bg-[#111214] dark:hover:border-[#57e07a]/50'
    >
      {/* 左侧 2:3 海报缩略图 */}
      <div className='relative h-[66px] w-[46px] shrink-0 overflow-hidden rounded-md bg-gray-200/80 dark:bg-[#23262d]'>
        {posterUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={posterUrl}
            alt={video.title}
            loading='lazy'
            referrerPolicy='no-referrer'
            onError={() => setPosterFailed(true)}
            className='h-full w-full object-cover transition-transform duration-300 group-hover:scale-105'
          />
        ) : (
          <div className='flex h-full w-full items-center justify-center text-gray-400 dark:text-gray-500'>
            <Film className='h-4 w-4' />
          </div>
        )}
        <span className='absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all group-hover:bg-black/35 group-hover:opacity-100'>
          <span className='flex h-6 w-6 items-center justify-center rounded-full bg-[#00b84d] text-white shadow'>
            <Play className='h-3 w-3 translate-x-[0.5px] fill-current' />
          </span>
        </span>
      </div>

      {/* 右侧影片信息 */}
      <div className='flex min-w-0 flex-1 flex-col justify-between py-0.5'>
        <div className='flex items-start justify-between gap-1.5'>
          <div className='flex min-w-0 items-center gap-1.5'>
            <span className='truncate text-xs font-semibold text-gray-900 transition-colors group-hover:text-[#009940] dark:text-gray-100 dark:group-hover:text-[#57e07a]'>
              {video.title}
            </span>
            {video.rating && (
              <span className='shrink-0 rounded bg-amber-500/15 px-1 py-0.2 text-[10px] font-semibold text-amber-600 dark:text-amber-400'>
                {video.rating}
              </span>
            )}
          </div>
          <span className='inline-flex shrink-0 items-center gap-0.5 rounded bg-[#00b84d]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#009940] transition-colors group-hover:bg-[#00b84d] group-hover:text-white dark:bg-[#00b84d]/15 dark:text-[#57e07a] dark:group-hover:bg-[#00d157] dark:group-hover:text-[#111214]'>
            <Play className='h-2.5 w-2.5 fill-current' />
            播放
          </span>
        </div>

        {metaParts.length > 0 && (
          <p className='truncate text-[10px] text-gray-500 dark:text-gray-400'>
            {metaParts.join(' · ')}
          </p>
        )}

        {video.actors ? (
          <p className='truncate text-[10px] text-gray-500 dark:text-gray-400'>
            主演：{video.actors}
          </p>
        ) : video.desc ? (
          <p className='truncate text-[10px] text-gray-500 dark:text-gray-400'>
            {video.desc}
          </p>
        ) : video.sourceName ? (
          <p className='truncate text-[10px] text-gray-400 dark:text-gray-500'>
            来源：{video.sourceName}
          </p>
        ) : null}
      </div>
    </Link>
  );
}

function ToolTraceIcon({ name }: { name: string }) {
  if (name === 'web_search') return <Globe className='h-3 w-3 shrink-0' />;
  if (name === 'search_media_info')
    return <BookOpen className='h-3 w-3 shrink-0' />;
  if (name === 'get_playback_info') return <Tv className='h-3 w-3 shrink-0' />;
  if (name === 'get_user_watch_history')
    return <History className='h-3 w-3 shrink-0' />;
  if (name === 'get_site_info') return <Info className='h-3 w-3 shrink-0' />;
  return <Film className='h-3 w-3 shrink-0' />;
}

function ToolTraceList({ traces }: { traces: ToolExecutionTrace[] }) {
  if (traces.length === 0) return null;
  return (
    <div className='mb-2 flex flex-wrap gap-1.5'>
      {traces.map((trace) => {
        const isRunning = trace.status === 'running';
        const isError = trace.status === 'error';
        return (
          <span
            key={trace.id}
            className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-tight ${
              isRunning
                ? 'border-[#00b84d]/40 bg-[#00b84d]/10 text-[#009940] dark:border-[#57e07a]/40 dark:bg-[#00b84d]/15 dark:text-[#57e07a]'
                : isError
                  ? 'border-red-300/60 bg-red-50 text-red-600 dark:border-red-500/40 dark:bg-red-950/30 dark:text-red-300'
                  : 'border-gray-200 bg-gray-100/80 text-gray-600 dark:border-[#3a3d44] dark:bg-[#23262d] dark:text-gray-300'
            }`}
            title={trace.error || `${trace.label}${trace.summary || ''}`}
          >
            {isRunning ? (
              <Loader2 className='h-3 w-3 shrink-0 animate-spin' />
            ) : isError ? (
              <AlertCircle className='h-3 w-3 shrink-0' />
            ) : (
              <CheckCircle2 className='h-3 w-3 shrink-0 text-[#00b84d] dark:text-[#57e07a]' />
            )}
            <ToolTraceIcon name={trace.name} />
            <span className='truncate'>
              {trace.label}
              {trace.summary ? ` ${trace.summary}` : ''}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/**
 * 统一 AI 观影助手聊天核心界面（播放页右侧栏与头部全站弹窗共用）。
 */
export default function AiAssistantChat({
  tools,
  contextHint,
  sessionKey,
  title = '爆米花',
  subtitle,
  welcomeContent,
  quickPrompts,
  getQuickReply,
  placeholder,
  runningToolText = '爆米花正在翻片库查资料...',
  layout = 'sidebar',
  visible = true,
  onClose,
  onVideoNavigate,
}: AiAssistantChatProps) {
  const isModal = layout === 'modal';
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const {
    messages,
    isRunning,
    isThinking,
    streamingContent,
    liveTraces,
    sendMessage,
    stop,
    clearMessages,
  } = useFrontendAgent({
    tools,
    contextHint,
    sessionKey,
  });

  const stickToBottomRef = useRef(true);
  const prevMessageCountRef = useRef(messages.length);

  useEffect(() => {
    if (!visible) return;
    const el = scrollRef.current;
    if (!el) return;
    const messageCountChanged = messages.length !== prevMessageCountRef.current;
    prevMessageCountRef.current = messages.length;
    if (messageCountChanged || stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [visible, messages, liveTraces, streamingContent, isThinking, isRunning]);

  useEffect(() => {
    if (!visible || !isModal) return;
    const isFinePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: fine)').matches;
    if (isFinePointer) {
      inputRef.current?.focus();
    }
  }, [visible, isModal]);

  const handleSubmit = async (text?: string) => {
    const query = (text ?? input).trim();
    if (!query || isRunning) return;
    if (text === undefined) {
      setInput('');
    }
    const localReply = text === undefined ? undefined : getQuickReply?.(text);
    if (localReply) await sendMessage(query, localReply);
    else await sendMessage(query);
  };

  return (
    <div className='flex h-full flex-col bg-white dark:bg-[#111214]'>
      {/* 顶部栏 */}
      <div
        className={`flex flex-shrink-0 items-center justify-between border-b dark:border-[#292c33] ${
          isModal
            ? 'border-gray-200/70 px-4 py-3'
            : 'border-gray-200/60 px-3.5 py-2.5'
        }`}
      >
        <div
          className={`flex min-w-0 items-center ${isModal ? 'gap-2.5' : 'gap-2'}`}
        >
          <span
            className={`flex shrink-0 items-center justify-center rounded-full bg-[#1b2820] text-[#a4ef69] ring-1 ring-inset ring-[#415044] ${
              isModal ? 'h-9 w-9' : 'h-7 w-7'
            }`}
          >
            <Popcorn
              aria-hidden='true'
              className={isModal ? 'h-5 w-5' : 'h-4 w-4'}
            />
          </span>
          <div className='min-w-0'>
            {isModal ? (
              <h2 className='truncate text-sm font-semibold text-gray-900 dark:text-gray-100'>
                {title}
              </h2>
            ) : (
              <h3 className='truncate text-sm font-semibold text-gray-900 dark:text-gray-100'>
                {title}
              </h3>
            )}
            <p className='truncate text-[11px] text-gray-500 dark:text-gray-400'>
              {subtitle}
            </p>
          </div>
        </div>

        <div className='flex flex-shrink-0 items-center gap-1'>
          {messages.length > 0 && (
            <button
              type='button'
              onClick={clearMessages}
              className={`flex items-center justify-center text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-[#23262d] dark:hover:text-gray-200 ${
                isModal ? 'h-8 w-8 rounded-lg' : 'h-7 w-7 rounded-md'
              }`}
              title='清空对话'
              aria-label='清空对话'
            >
              <Trash2 className={isModal ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
            </button>
          )}
          <button
            type='button'
            onClick={onClose}
            className={`flex items-center justify-center text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-[#23262d] dark:hover:text-white ${
              isModal ? 'h-8 w-8 rounded-lg' : 'h-7 w-7 rounded-md'
            }`}
            aria-label='关闭爆米花'
          >
            <X className='h-4 w-4' />
          </button>
        </div>
      </div>

      {/* 对话区域 */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottomRef.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        className={`flex-1 overflow-y-auto ${
          isModal ? 'space-y-3.5 px-4 py-4' : 'space-y-3 px-3.5 py-3'
        }`}
      >
        {messages.length === 0 ? (
          <div
            className={
              isModal ? 'mx-auto max-w-2xl space-y-4 pt-2' : 'space-y-3 pt-2'
            }
          >
            <div
              className={`rounded-xl border border-gray-200/70 bg-gray-50/80 text-xs leading-relaxed text-gray-600 dark:border-[#292c33] dark:bg-[#1a1c22] dark:text-gray-300 ${
                isModal ? 'p-3.5' : 'p-3'
              }`}
            >
              {welcomeContent}
            </div>

            <div className={isModal ? 'space-y-2' : 'space-y-1.5'}>
              <p className='text-[11px] font-medium text-gray-400 dark:text-gray-500'>
                想聊点什么？直接点一句开聊
              </p>
              <div
                className={
                  isModal
                    ? 'grid grid-cols-1 gap-2 sm:grid-cols-2'
                    : 'space-y-1.5'
                }
              >
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type='button'
                    onClick={() => void handleSubmit(prompt)}
                    className={`block w-full rounded-lg border border-gray-200/80 bg-white px-3 text-left text-xs text-gray-700 transition-colors hover:border-[#00b84d]/50 hover:bg-[#00b84d]/5 hover:text-[#009940] dark:border-[#292c33] dark:bg-[#1a1c22] dark:text-gray-300 dark:hover:border-[#57e07a]/40 dark:hover:bg-[#00b84d]/10 dark:hover:text-[#57e07a] ${
                      isModal ? 'py-2.5 leading-relaxed' : 'py-2'
                    }`}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            const siteVideos = isUser
              ? []
              : extractSiteVideoCards(msg.toolTraces);

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] rounded-xl text-xs leading-relaxed ${
                    isModal ? 'px-3.5 py-2.5 sm:max-w-[88%]' : 'px-3 py-2'
                  } ${
                    isUser
                      ? 'bg-[#00b84d] text-white'
                      : msg.error
                        ? 'border border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-300'
                        : 'border border-gray-200/80 bg-gray-50 text-gray-800 dark:border-[#292c33] dark:bg-[#1a1c22] dark:text-gray-200'
                  }`}
                >
                  {!isUser && msg.toolTraces && msg.toolTraces.length > 0 && (
                    <ToolTraceList traces={msg.toolTraces} />
                  )}

                  {isUser ? (
                    <div className='whitespace-pre-wrap break-words'>
                      {msg.content}
                    </div>
                  ) : (
                    <SimpleMarkdown
                      onInternalNavigate={onVideoNavigate}
                      content={msg.content}
                    />
                  )}

                  {/* 站内片源快捷播放卡片 */}
                  {siteVideos.length > 0 && (
                    <div
                      className={`border-t border-gray-200/70 dark:border-[#2c3038] ${
                        isModal
                          ? 'mt-3 space-y-2 pt-2.5'
                          : 'mt-2.5 space-y-1.5 pt-2'
                      }`}
                    >
                      <p className='text-[11px] font-medium text-gray-500 dark:text-gray-400'>
                        站内可播片源
                      </p>
                      <div
                        className={
                          isModal
                            ? 'grid grid-cols-1 gap-2 sm:grid-cols-2'
                            : 'space-y-1.5'
                        }
                      >
                        {siteVideos.map((video) => (
                          <SiteVideoMiniCard
                            key={video.playPath}
                            video={video}
                            onNavigate={onVideoNavigate}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 联网搜索参考来源 */}
                  {!isUser && msg.citations && msg.citations.length > 0 && (
                    <div
                      className={`space-y-1 border-t border-gray-200/70 dark:border-[#2c3038] ${
                        isModal ? 'mt-3 pt-2.5' : 'mt-2.5 pt-2'
                      }`}
                    >
                      <p className='flex items-center gap-1 text-[11px] font-medium text-gray-500 dark:text-gray-400'>
                        <Globe className='h-3 w-3' />
                        联网参考来源
                      </p>
                      <ul className='space-y-1'>
                        {msg.citations.slice(0, 5).map((cite, citeIndex) => {
                          const safeHref = isSafeExternalUrl(cite.url);
                          return (
                            <li key={`${cite.url}-${citeIndex}`}>
                              {safeHref ? (
                                <a
                                  href={cite.url}
                                  target='_blank'
                                  rel='noopener noreferrer'
                                  className='flex items-center gap-1 text-[11px] text-[#009940] hover:underline dark:text-[#57e07a]'
                                >
                                  <ExternalLink className='h-2.5 w-2.5 shrink-0' />
                                  <span className='truncate'>{cite.title}</span>
                                </a>
                              ) : (
                                <span className='flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400'>
                                  <span className='truncate'>{cite.title}</span>
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {/* 运行中状态、流式内容与实时工具轨迹 */}
        {isRunning && (
          <div className='flex flex-col items-start'>
            <div
              className={`max-w-[92%] rounded-xl border border-gray-200/80 bg-gray-50 text-xs text-gray-800 dark:border-[#292c33] dark:bg-[#1a1c22] dark:text-gray-200 ${
                isModal ? 'px-3.5 py-2.5 sm:max-w-[88%]' : 'px-3 py-2'
              }`}
            >
              {liveTraces.length > 0 && <ToolTraceList traces={liveTraces} />}
              {streamingContent ? (
                <SimpleMarkdown
                  onInternalNavigate={onVideoNavigate}
                  content={streamingContent}
                />
              ) : (
                <div className='flex items-center gap-1.5 text-gray-600 dark:text-gray-300'>
                  <Loader2 className='h-3.5 w-3.5 animate-spin text-[#00b84d] dark:text-[#57e07a]' />
                  <span>
                    {liveTraces.some((t) => t.status === 'running')
                      ? runningToolText
                      : isThinking
                        ? '爆米花正在组织安利...'
                        : '爆米花正在敲字...'}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 底部输入栏 */}
      <div
        className={`flex-shrink-0 border-t bg-white dark:border-[#292c33] dark:bg-[#111214] ${
          isModal
            ? 'border-gray-200/70 p-3'
            : 'border-gray-200/60 p-2.5 pb-[calc(4.25rem+env(safe-area-inset-bottom))] md:pb-2.5'
        }`}
      >
        <div
          className={`flex items-end gap-2 rounded-xl border border-gray-200 bg-gray-50 focus-within:border-[#00b84d] dark:border-[#2e323b] dark:bg-[#1a1c22] dark:focus-within:border-[#57e07a] ${
            isModal ? 'px-3 py-2' : 'px-2.5 py-1.5'
          }`}
        >
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.nativeEvent.keyCode !== 229
              ) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            rows={2}
            placeholder={placeholder}
            disabled={isRunning}
            className={`flex-1 resize-none border-0 bg-transparent p-0 text-xs leading-relaxed text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-0 disabled:opacity-60 dark:text-gray-100 dark:placeholder:text-gray-500 ${
              isModal ? 'max-h-28' : 'max-h-24'
            }`}
          />
          {isRunning ? (
            <button
              type='button'
              onClick={stop}
              className='flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-500 text-white transition-colors hover:bg-red-600'
              title='停止生成'
              aria-label='停止生成'
            >
              <Square className='h-3.5 w-3.5 fill-current' />
            </button>
          ) : (
            <button
              type='button'
              onClick={() => void handleSubmit()}
              disabled={!input.trim()}
              className='flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#00b84d] text-white transition-colors hover:bg-[#009940] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#00d157] dark:text-[#111214] dark:hover:bg-[#57e07a]'
              title='发送'
              aria-label='发送消息'
            >
              <Send className='h-3.5 w-3.5' />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
