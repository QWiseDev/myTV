'use client';

import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Film,
  Globe,
  Info,
  Loader2,
  Play,
  Send,
  Sparkles,
  Square,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { ToolExecutionTrace } from '@/lib/ai-agent/types';
import { useFrontendAgent } from '@/hooks/useFrontendAgent';
import {
  type PlayPageAiContextSource,
  usePlayPageAiTools,
} from '@/hooks/usePlayPageAiTools';

import { useSite } from '@/components/SiteProvider';

import SimpleMarkdown from './SimpleMarkdown';

interface SiteSearchVideoCard {
  title: string;
  year?: string;
  sourceName?: string;
  episodesCount?: number;
  remarks?: string;
  playPath: string;
}

export interface PlayAiAssistantPanelProps {
  contextSource: PlayPageAiContextSource;
  onClose: () => void;
}

const QUICK_PROMPTS = [
  '我现在看到哪一集、什么进度了？',
  '介绍一下这部剧的剧情、评分和主演',
  '联网搜一下这部剧的口碑和幕后花絮',
  '介绍一下本网站的功能和可用片源',
];

function extractSiteVideoCards(
  traces: ToolExecutionTrace[] | undefined,
): SiteSearchVideoCard[] {
  if (!traces || traces.length === 0) return [];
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
      cards.push({
        title,
        year: typeof record.year === 'string' ? record.year : undefined,
        sourceName:
          typeof record.sourceName === 'string' ? record.sourceName : undefined,
        episodesCount:
          typeof record.episodesCount === 'number'
            ? record.episodesCount
            : undefined,
        remarks:
          typeof record.remarks === 'string' ? record.remarks : undefined,
        playPath,
      });
    }
  }

  return cards.slice(0, 6);
}

function ToolTraceIcon({ name }: { name: string }) {
  if (name === 'web_search') return <Globe className='h-3 w-3 shrink-0' />;
  if (name === 'search_media_info')
    return <BookOpen className='h-3 w-3 shrink-0' />;
  if (name === 'get_playback_info') return <Tv className='h-3 w-3 shrink-0' />;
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

export default function PlayAiAssistantPanel({
  contextSource,
  onClose,
}: PlayAiAssistantPanelProps) {
  const { siteName } = useSite();
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const tools = usePlayPageAiTools(contextSource);

  const contextHint = useMemo(
    () => ({
      page: '播放页 (/play)',
      siteName,
      videoTitle: contextSource.detail?.title || contextSource.videoTitle,
    }),
    [contextSource.detail?.title, contextSource.videoTitle, siteName],
  );

  const sessionKey = `${contextSource.currentSource}:${contextSource.currentId}:${contextSource.videoTitle}`;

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

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, liveTraces, streamingContent, isThinking, isRunning]);

  const handleSubmit = async (text?: string) => {
    const query = (text ?? input).trim();
    if (!query || isRunning) return;
    if (text === undefined) {
      setInput('');
    }
    await sendMessage(query);
  };

  const displayTitle =
    contextSource.detail?.title || contextSource.videoTitle || '当前影片';
  const episodeBadge =
    contextSource.totalEpisodes > 1
      ? contextSource.detail?.episodes_titles?.[
          contextSource.currentEpisodeIndex
        ]?.trim() || `第 ${contextSource.currentEpisodeIndex + 1} 集`
      : '';

  return (
    <div className='flex h-full flex-col bg-white dark:bg-[#111214]'>
      {/* 顶部栏 */}
      <div className='flex flex-shrink-0 items-center justify-between border-b border-gray-200/60 px-3.5 py-2.5 dark:border-[#292c33]'>
        <div className='flex min-w-0 items-center gap-2'>
          <span className='flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#00b84d]/15 text-[#00b84d] dark:bg-[#00b84d]/20 dark:text-[#57e07a]'>
            <Sparkles className='h-3.5 w-3.5' />
          </span>
          <div className='min-w-0'>
            <h3 className='truncate text-sm font-semibold text-gray-900 dark:text-gray-100'>
              AI 观影助手
            </h3>
            <p className='truncate text-[11px] text-gray-500 dark:text-gray-400'>
              {displayTitle}
              {episodeBadge ? ` · ${episodeBadge}` : ''}
            </p>
          </div>
        </div>

        <div className='flex flex-shrink-0 items-center gap-1'>
          {messages.length > 0 && (
            <button
              type='button'
              onClick={clearMessages}
              className='flex h-7 w-7 items-center justify-center rounded-md text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-[#23262d] dark:hover:text-gray-200'
              title='清空对话'
              aria-label='清空对话'
            >
              <Trash2 className='h-3.5 w-3.5' />
            </button>
          )}
          <button
            type='button'
            onClick={onClose}
            className='flex h-7 w-7 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-[#23262d] dark:hover:text-white'
            aria-label='关闭 AI 助手'
          >
            <X className='h-4 w-4' />
          </button>
        </div>
      </div>

      {/* 对话区域 */}
      <div
        ref={scrollRef}
        className='flex-1 space-y-3 overflow-y-auto px-3.5 py-3'
      >
        {messages.length === 0 ? (
          <div className='space-y-3 pt-2'>
            <div className='rounded-xl border border-gray-200/70 bg-gray-50/80 p-3 text-xs leading-relaxed text-gray-600 dark:border-[#292c33] dark:bg-[#1a1c22] dark:text-gray-300'>
              我可以实时读取你当前正在观看的
              <span className='font-medium text-gray-900 dark:text-gray-100'>
                剧集详情、集数与播放进度
              </span>
              ，查询本站点信息与可播片源，也能直接
              <span className='font-medium text-[#009940] dark:text-[#57e07a]'>
                联网搜索
              </span>
              剧情解析、演员资料和口碑评价。
            </div>

            <div className='space-y-1.5'>
              <p className='text-[11px] font-medium text-gray-400 dark:text-gray-500'>
                试试这样问我
              </p>
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type='button'
                  onClick={() => void handleSubmit(prompt)}
                  className='block w-full rounded-lg border border-gray-200/80 bg-white px-3 py-2 text-left text-xs text-gray-700 transition-colors hover:border-[#00b84d]/50 hover:bg-[#00b84d]/5 hover:text-[#009940] dark:border-[#292c33] dark:bg-[#1a1c22] dark:text-gray-300 dark:hover:border-[#57e07a]/40 dark:hover:bg-[#00b84d]/10 dark:hover:text-[#57e07a]'
                >
                  {prompt}
                </button>
              ))}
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
                  className={`max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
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
                    <SimpleMarkdown content={msg.content} />
                  )}

                  {/* 站内片源快捷播放卡片 */}
                  {siteVideos.length > 0 && (
                    <div className='mt-2.5 space-y-1.5 border-t border-gray-200/70 pt-2 dark:border-[#2c3038]'>
                      <p className='text-[11px] font-medium text-gray-500 dark:text-gray-400'>
                        站内可播片源
                      </p>
                      <div className='space-y-1'>
                        {siteVideos.map((video) => (
                          <Link
                            key={video.playPath}
                            href={video.playPath}
                            className='flex items-center justify-between gap-2 rounded-lg border border-gray-200/70 bg-white px-2.5 py-1.5 text-[11px] transition-colors hover:border-[#00b84d]/50 hover:text-[#009940] dark:border-[#2e323b] dark:bg-[#111214] dark:hover:border-[#57e07a]/50 dark:hover:text-[#57e07a]'
                          >
                            <span className='min-w-0 truncate font-medium'>
                              {video.title}
                              {video.year ? ` (${video.year})` : ''}
                            </span>
                            <span className='inline-flex shrink-0 items-center gap-1 text-[10px] text-[#00b84d] dark:text-[#57e07a]'>
                              <Play className='h-2.5 w-2.5 fill-current' />
                              播放
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 联网搜索参考来源 */}
                  {!isUser && msg.citations && msg.citations.length > 0 && (
                    <div className='mt-2.5 space-y-1 border-t border-gray-200/70 pt-2 dark:border-[#2c3038]'>
                      <p className='flex items-center gap-1 text-[11px] font-medium text-gray-500 dark:text-gray-400'>
                        <Globe className='h-3 w-3' />
                        联网参考来源
                      </p>
                      <ul className='space-y-1'>
                        {msg.citations.slice(0, 5).map((cite) => (
                          <li key={cite.url}>
                            <a
                              href={cite.url}
                              target='_blank'
                              rel='noopener noreferrer'
                              className='flex items-center gap-1 text-[11px] text-[#009940] hover:underline dark:text-[#57e07a]'
                            >
                              <ExternalLink className='h-2.5 w-2.5 shrink-0' />
                              <span className='truncate'>{cite.title}</span>
                            </a>
                          </li>
                        ))}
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
            <div className='max-w-[92%] rounded-xl border border-gray-200/80 bg-gray-50 px-3 py-2 text-xs text-gray-800 dark:border-[#292c33] dark:bg-[#1a1c22] dark:text-gray-200'>
              {liveTraces.length > 0 && <ToolTraceList traces={liveTraces} />}
              {streamingContent ? (
                <SimpleMarkdown content={streamingContent} />
              ) : (
                <div className='flex items-center gap-1.5 text-gray-600 dark:text-gray-300'>
                  <Loader2 className='h-3.5 w-3.5 animate-spin text-[#00b84d] dark:text-[#57e07a]' />
                  <span>
                    {liveTraces.some((t) => t.status === 'running')
                      ? '正在调用页面工具获取信息...'
                      : isThinking
                        ? '正在深度思考...'
                        : '正在整理回答...'}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 底部输入栏 */}
      <div className='flex-shrink-0 border-t border-gray-200/60 bg-white p-2.5 pb-[calc(4.25rem+env(safe-area-inset-bottom))] dark:border-[#292c33] dark:bg-[#111214] md:pb-2.5'>
        <div className='flex items-end gap-2 rounded-xl border border-gray-200 bg-gray-50 px-2.5 py-1.5 focus-within:border-[#00b84d] dark:border-[#2e323b] dark:bg-[#1a1c22] dark:focus-within:border-[#57e07a]'>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            rows={2}
            placeholder='问剧情、当前进度、站点信息或联网查资料…'
            disabled={isRunning}
            className='max-h-24 flex-1 resize-none border-0 bg-transparent p-0 text-xs leading-relaxed text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-0 disabled:opacity-60 dark:text-gray-100 dark:placeholder:text-gray-500'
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
