'use client';

import { Loader2, Popcorn, Send, Square, Trash2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';

import type { FrontendAgentTool } from '@/lib/ai-agent/client';
import type { AgentChatApiRequest } from '@/lib/ai-agent/types';
import { useFrontendAgent } from '@/hooks/useFrontendAgent';

import { ChatMessageBubble } from '@/components/ai-assistant/ChatMessageBubble';
import { ToolTraceList } from '@/components/ai-assistant/ToolTraceList';
import SimpleMarkdown from '@/components/play/SimpleMarkdown';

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
          messages.map((msg) => (
            <ChatMessageBubble
              key={msg.id}
              message={msg}
              isModal={isModal}
              onVideoNavigate={onVideoNavigate}
            />
          ))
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
