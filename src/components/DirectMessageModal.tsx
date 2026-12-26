'use client';

import {
  ArrowLeft,
  CheckCheck,
  MessageSquare,
  RefreshCw,
  Reply,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import {
  type DirectMessage,
  type DirectMessageReplyQuote,
  type DirectMessageThreadSummary,
  DM_MAX_CONTENT_LENGTH,
  DM_MAX_QUOTE_LENGTH,
  type OnlineUserPresence,
} from '@/lib/direct-messages';
import { useScrollLock } from '@/hooks/useScrollLock';

type SidebarTab = 'threads' | 'online';

interface DirectMessageModalProps {
  isOpen: boolean;
  onClose: () => void;
  me: string;
  activePeer: string | null;
  onSelectPeer: (peer: string | null) => void;
  threads: DirectMessageThreadSummary[];
  onlineUsers: OnlineUserPresence[];
  messages: DirectMessage[];
  unreadTotal: number;
  loading: boolean;
  loadingThread: boolean;
  error: string | null;
  onRefresh: () => void;
  onMarkAllRead: () => void;
  onDeleteThread: (peer: string) => void;
  onSendMessage: (
    to: string,
    content: string,
    replyTo?: DirectMessageReplyQuote,
  ) => Promise<{ ok: boolean; error?: string; message?: DirectMessage }>;
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function formatMessageTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const now = new Date();
  if (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  ) {
    return `${hh}:${mm}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`;
}

function avatarInitial(username: string): string {
  const trimmed = username.trim();
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : '?';
}

export default function DirectMessageModal({
  isOpen,
  onClose,
  me,
  activePeer,
  onSelectPeer,
  threads,
  onlineUsers,
  messages,
  unreadTotal,
  loading,
  loadingThread,
  error,
  onRefresh,
  onMarkAllRead,
  onDeleteThread,
  onSendMessage,
}: DirectMessageModalProps) {
  const [selectedTab, setSelectedTab] = useState<SidebarTab | null>(null);
  const [draft, setDraft] = useState('');
  const [replyTarget, setReplyTarget] =
    useState<DirectMessageReplyQuote | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useScrollLock(isOpen);

  // 无历史会话且存在在线用户时默认显示在线标签，方便直接发私信
  const sidebarTab: SidebarTab =
    selectedTab ??
    (threads.length === 0 && onlineUsers.length > 0 ? 'online' : 'threads');

  const onlineSet = useMemo(
    () => new Set(onlineUsers.map((user) => user.username)),
    [onlineUsers],
  );
  const activePeerOnline = activePeer ? onlineSet.has(activePeer) : false;

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !activePeer) return;
    inputRef.current?.focus();
  }, [activePeer, isOpen]);

  useEffect(() => {
    if (!isOpen || !activePeer) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [activePeer, isOpen, messages.length]);

  if (!isOpen || typeof document === 'undefined') {
    return null;
  }

  const handleSelectPeer = (peer: string) => {
    setReplyTarget(null);
    setSendError(null);
    onSelectPeer(peer);
  };

  const handleStartReply = (msg: DirectMessage) => {
    setReplyTarget({
      id: msg.id,
      from: msg.from,
      content: msg.content.slice(0, DM_MAX_QUOTE_LENGTH),
    });
    setSendError(null);
    inputRef.current?.focus();
  };

  const handleSend = async () => {
    if (!activePeer || sending) return;
    const content = draft.trim();
    if (!content) {
      setSendError('请输入私信内容');
      return;
    }
    if (content.length > DM_MAX_CONTENT_LENGTH) {
      setSendError(`私信内容不能超过 ${DM_MAX_CONTENT_LENGTH} 字`);
      return;
    }

    setSending(true);
    setSendError(null);
    const result = await onSendMessage(
      activePeer,
      content,
      replyTarget ?? undefined,
    );
    setSending(false);
    if (!result.ok) {
      setSendError(result.error || '发送失败');
      return;
    }
    setDraft('');
    setReplyTarget(null);
    inputRef.current?.focus();
  };

  return createPortal(
    <div
      role='dialog'
      aria-modal='true'
      aria-label='站内私信'
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className='fixed inset-0 z-[920] flex items-center justify-center bg-black/60 p-2 backdrop-blur-sm sm:p-5'
    >
      <div className='flex h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-gray-200/80 bg-white shadow-2xl dark:border-[#292c33] dark:bg-[#111214] sm:h-[80vh] sm:max-h-[720px]'>
        {/* 顶栏 */}
        <div className='flex shrink-0 items-center justify-between border-b border-gray-200 px-4 py-3 dark:border-[#292c33]'>
          <div className='flex items-center gap-2.5'>
            <div className='flex h-8 w-8 items-center justify-center rounded-xl bg-[#00b84d]/15 text-[#009940] dark:text-[#57e07a]'>
              <MessageSquare className='h-4 w-4' />
            </div>
            <div>
              <h2 className='text-sm font-semibold text-gray-900 dark:text-gray-100'>
                站内私信
              </h2>
              <p className='text-[11px] text-gray-500 dark:text-gray-400'>
                在线 {onlineUsers.length} 人
                {unreadTotal > 0 ? ` · ${unreadTotal} 条未读` : ''}
              </p>
            </div>
          </div>
          <div className='flex items-center gap-1'>
            {unreadTotal > 0 && (
              <button
                type='button'
                onClick={onMarkAllRead}
                className='inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-white'
              >
                <CheckCheck className='h-3.5 w-3.5' />
                <span className='hidden sm:inline'>全部已读</span>
              </button>
            )}
            <button
              type='button'
              onClick={onRefresh}
              aria-label='刷新私信'
              className='rounded-lg p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-white'
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              />
            </button>
            <button
              type='button'
              onClick={onClose}
              aria-label='关闭私信'
              className='rounded-lg p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-white'
            >
              <X className='h-4 w-4' />
            </button>
          </div>
        </div>

        {/* 主体双栏（移动端单栏切换） */}
        <div className='flex min-h-0 flex-1 overflow-hidden'>
          {/* 左栏：会话 / 在线用户列表 */}
          <aside
            className={`${
              activePeer ? 'hidden sm:flex' : 'flex'
            } w-full shrink-0 flex-col border-r border-gray-200 bg-gray-50/70 dark:border-[#292c33] dark:bg-[#16171b] sm:w-72`}
          >
            <div className='flex gap-1 border-b border-gray-200 p-2 dark:border-[#292c33]'>
              <button
                type='button'
                onClick={() => setSelectedTab('threads')}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
                  sidebarTab === 'threads'
                    ? 'bg-white text-gray-900 shadow-sm dark:bg-[#23252c] dark:text-white'
                    : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                }`}
              >
                <MessageSquare className='h-3.5 w-3.5' />
                会话
                {unreadTotal > 0 && (
                  <span className='inline-flex min-w-[16px] items-center justify-center rounded-full bg-[#fa5555] px-1 text-[10px] font-semibold text-white'>
                    {unreadTotal > 99 ? '99+' : unreadTotal}
                  </span>
                )}
              </button>
              <button
                type='button'
                onClick={() => setSelectedTab('online')}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
                  sidebarTab === 'online'
                    ? 'bg-white text-gray-900 shadow-sm dark:bg-[#23252c] dark:text-white'
                    : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                }`}
              >
                <Users className='h-3.5 w-3.5' />
                在线 ({onlineUsers.length})
              </button>
            </div>

            {error && (
              <div className='mx-2 mt-2 rounded-lg bg-[#fa5555]/10 px-2.5 py-1.5 text-xs text-[#fa5555]'>
                {error}
              </div>
            )}

            <div className='min-h-0 flex-1 overflow-y-auto p-1.5'>
              {sidebarTab === 'online' ? (
                onlineUsers.length === 0 ? (
                  <div className='flex flex-col items-center justify-center gap-1.5 px-4 py-12 text-center'>
                    <Users className='h-8 w-8 text-gray-300 dark:text-gray-600' />
                    <p className='text-xs text-gray-500 dark:text-gray-400'>
                      当前暂无其他在线用户
                    </p>
                  </div>
                ) : (
                  <div className='space-y-1'>
                    {onlineUsers.map((user) => {
                      const selected = activePeer === user.username;
                      return (
                        <button
                          key={user.username}
                          type='button'
                          onClick={() => handleSelectPeer(user.username)}
                          className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                            selected
                              ? 'bg-[#00b84d]/12 text-gray-900 dark:bg-[#00b84d]/20 dark:text-white'
                              : 'hover:bg-white dark:hover:bg-white/5'
                          }`}
                        >
                          <div className='relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#00b84d]/15 text-xs font-semibold text-[#009940] dark:text-[#57e07a]'>
                            {avatarInitial(user.username)}
                            <span className='absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#00b84d] dark:border-[#16171b]' />
                          </div>
                          <div className='min-w-0 flex-1'>
                            <div className='truncate text-sm font-medium text-gray-900 dark:text-gray-100'>
                              {user.username}
                            </div>
                            <div className='text-[11px] text-[#009940] dark:text-[#57e07a]'>
                              在线 · 点击发私信
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )
              ) : threads.length === 0 ? (
                <div className='flex flex-col items-center justify-center gap-2 px-4 py-12 text-center'>
                  <MessageSquare className='h-8 w-8 text-gray-300 dark:text-gray-600' />
                  <p className='text-xs text-gray-500 dark:text-gray-400'>
                    暂无私信会话
                  </p>
                  <button
                    type='button'
                    onClick={() => setSelectedTab('online')}
                    className='rounded-full bg-[#00b84d] px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-[#009940]'
                  >
                    查看在线用户
                  </button>
                </div>
              ) : (
                <div className='space-y-1'>
                  {threads.map((thread) => {
                    const selected = activePeer === thread.peer;
                    return (
                      <div
                        key={thread.peer}
                        className={`group flex items-center gap-1 rounded-xl px-1 transition-colors ${
                          selected
                            ? 'bg-[#00b84d]/12 dark:bg-[#00b84d]/20'
                            : 'hover:bg-white dark:hover:bg-white/5'
                        }`}
                      >
                        <button
                          type='button'
                          onClick={() => handleSelectPeer(thread.peer)}
                          className='flex min-w-0 flex-1 items-center gap-2.5 px-1.5 py-2 text-left'
                        >
                          <div className='relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-200 text-xs font-semibold text-gray-700 dark:bg-[#2a2d36] dark:text-gray-200'>
                            {avatarInitial(thread.peer)}
                            <span
                              className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-[#16171b] ${
                                thread.online
                                  ? 'bg-[#00b84d]'
                                  : 'bg-gray-400 dark:bg-gray-600'
                              }`}
                            />
                          </div>
                          <div className='min-w-0 flex-1'>
                            <div className='flex items-center justify-between gap-1'>
                              <span className='truncate text-sm font-medium text-gray-900 dark:text-gray-100'>
                                {thread.peer}
                              </span>
                              <span className='shrink-0 text-[10px] text-gray-400 dark:text-gray-500'>
                                {formatRelativeTime(thread.updatedAt)}
                              </span>
                            </div>
                            <div className='mt-0.5 flex items-center justify-between gap-1'>
                              <span className='truncate text-xs text-gray-500 dark:text-gray-400'>
                                {thread.lastSender === me ? '我: ' : ''}
                                {thread.lastMessage}
                              </span>
                              {thread.unreadCount > 0 && (
                                <span className='inline-flex min-w-[18px] shrink-0 items-center justify-center rounded-full bg-[#fa5555] px-1 text-[10px] font-bold text-white'>
                                  {thread.unreadCount > 99
                                    ? '99+'
                                    : thread.unreadCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                        <button
                          type='button'
                          onClick={() => onDeleteThread(thread.peer)}
                          aria-label={`移除与 ${thread.peer} 的会话`}
                          className='rounded-lg p-1.5 text-gray-400 opacity-0 transition-opacity hover:bg-gray-200/70 hover:text-[#fa5555] group-hover:opacity-100 focus:opacity-100 dark:hover:bg-white/10'
                        >
                          <Trash2 className='h-3.5 w-3.5' />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          {/* 右栏：会话详情与输入框 */}
          <section
            className={`${
              activePeer ? 'flex' : 'hidden sm:flex'
            } min-w-0 flex-1 flex-col bg-white dark:bg-[#111214]`}
          >
            {!activePeer ? (
              <div className='flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center'>
                <MessageSquare className='h-10 w-10 text-gray-300 dark:text-gray-700' />
                <p className='text-sm font-medium text-gray-600 dark:text-gray-300'>
                  选择一位在线用户或历史会话
                </p>
                <p className='text-xs text-gray-400 dark:text-gray-500'>
                  支持实时提醒与引用回复消息
                </p>
              </div>
            ) : (
              <>
                <div className='flex shrink-0 items-center gap-2.5 border-b border-gray-200 px-3 py-2.5 dark:border-[#292c33]'>
                  <button
                    type='button'
                    onClick={() => {
                      setReplyTarget(null);
                      setSendError(null);
                      onSelectPeer(null);
                    }}
                    aria-label='返回会话列表'
                    className='rounded-lg p-1 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-white/10 sm:hidden'
                  >
                    <ArrowLeft className='h-4 w-4' />
                  </button>
                  <div className='relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#00b84d]/15 text-xs font-semibold text-[#009940] dark:text-[#57e07a]'>
                    {avatarInitial(activePeer)}
                    <span
                      className={`absolute bottom-0 right-0 h-2 w-2 rounded-full border-2 border-white dark:border-[#111214] ${
                        activePeerOnline
                          ? 'bg-[#00b84d]'
                          : 'bg-gray-400 dark:bg-gray-600'
                      }`}
                    />
                  </div>
                  <div className='min-w-0 flex-1'>
                    <div className='truncate text-sm font-semibold text-gray-900 dark:text-gray-100'>
                      {activePeer}
                    </div>
                    <div
                      className={`text-[11px] ${
                        activePeerOnline
                          ? 'text-[#009940] dark:text-[#57e07a]'
                          : 'text-gray-400 dark:text-gray-500'
                      }`}
                    >
                      {activePeerOnline ? '当前在线' : '当前离线 · 可发送留言'}
                    </div>
                  </div>
                </div>

                <div className='min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3'>
                  {loadingThread && messages.length === 0 ? (
                    <div className='flex h-full items-center justify-center text-xs text-gray-400'>
                      正在加载聊天记录…
                    </div>
                  ) : messages.length === 0 ? (
                    <div className='flex h-full flex-col items-center justify-center gap-1.5 text-center'>
                      <p className='text-sm text-gray-500 dark:text-gray-400'>
                        和 {activePeer} 打个招呼吧
                      </p>
                      <p className='text-xs text-gray-400 dark:text-gray-500'>
                        发送的第一条消息将自动通知对方
                      </p>
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const isMine = msg.from === me;
                      return (
                        <div
                          key={msg.id}
                          className={`group flex flex-col ${
                            isMine ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div
                            className={`flex max-w-[82%] items-end gap-1.5 ${
                              isMine ? 'flex-row-reverse' : 'flex-row'
                            }`}
                          >
                            <div
                              className={`rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap ${
                                isMine
                                  ? 'rounded-br-sm bg-[#00b84d] text-white'
                                  : 'rounded-bl-sm bg-gray-100 text-gray-900 dark:bg-[#1e2026] dark:text-gray-100'
                              }`}
                            >
                              {msg.replyTo && (
                                <div
                                  className={`mb-1.5 rounded-lg border-l-2 px-2 py-1 text-xs ${
                                    isMine
                                      ? 'border-white/70 bg-black/15 text-white/90'
                                      : 'border-[#00b84d] bg-black/5 text-gray-600 dark:bg-white/5 dark:text-gray-300'
                                  }`}
                                >
                                  <span className='font-medium'>
                                    回复 @{msg.replyTo.from}：
                                  </span>
                                  <span>{msg.replyTo.content}</span>
                                </div>
                              )}
                              <div>{msg.content}</div>
                            </div>
                            <button
                              type='button'
                              onClick={() => handleStartReply(msg)}
                              aria-label={`回复 ${msg.from} 的消息`}
                              className='mb-0.5 inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-1 text-[11px] text-gray-400 opacity-0 transition-opacity hover:bg-gray-100 hover:text-gray-700 group-hover:opacity-100 focus:opacity-100 dark:hover:bg-white/10 dark:hover:text-gray-200'
                            >
                              <Reply className='h-3 w-3' />
                              回复
                            </button>
                          </div>
                          <span className='mt-1 px-1 text-[10px] text-gray-400 dark:text-gray-500'>
                            {formatMessageTime(msg.createdAt)}
                          </span>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* 输入区 */}
                <div className='shrink-0 border-t border-gray-200 bg-gray-50/50 p-3 dark:border-[#292c33] dark:bg-[#16171b]'>
                  {replyTarget && (
                    <div className='mb-2 flex items-center justify-between gap-2 rounded-lg border-l-2 border-[#00b84d] bg-[#00b84d]/10 px-2.5 py-1.5 text-xs text-gray-700 dark:text-gray-200'>
                      <div className='min-w-0 truncate'>
                        <span className='font-medium text-[#009940] dark:text-[#57e07a]'>
                          正在回复 @{replyTarget.from}：
                        </span>
                        <span>{replyTarget.content}</span>
                      </div>
                      <button
                        type='button'
                        onClick={() => setReplyTarget(null)}
                        aria-label='取消引用回复'
                        className='shrink-0 rounded p-0.5 text-gray-500 hover:bg-black/10 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-white'
                      >
                        <X className='h-3.5 w-3.5' />
                      </button>
                    </div>
                  )}

                  {sendError && (
                    <p className='mb-2 text-xs text-[#fa5555]'>{sendError}</p>
                  )}

                  <div className='flex items-end gap-2'>
                    <textarea
                      ref={inputRef}
                      rows={2}
                      maxLength={DM_MAX_CONTENT_LENGTH}
                      value={draft}
                      onChange={(event) => {
                        setDraft(event.target.value);
                        if (sendError) setSendError(null);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Enter' &&
                          !event.shiftKey &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault();
                          void handleSend();
                        }
                      }}
                      placeholder={`发消息给 ${activePeer}…（Enter 发送，Shift+Enter 换行）`}
                      className='min-h-[44px] flex-1 resize-none rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:border-[#00b84d] focus:outline-none focus:ring-1 focus:ring-[#00b84d] dark:border-[#2e313a] dark:bg-[#111214] dark:text-gray-100 dark:placeholder-gray-500'
                    />
                    <button
                      type='button'
                      disabled={sending || !draft.trim()}
                      onClick={() => void handleSend()}
                      className='inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#00b84d] px-4 text-sm font-medium text-white transition-colors hover:bg-[#009940] disabled:cursor-not-allowed disabled:opacity-50'
                    >
                      <Send className='h-4 w-4' />
                      发送
                    </button>
                  </div>
                  <div className='mt-1 flex justify-end text-[10px] text-gray-400 dark:text-gray-500'>
                    {draft.length} / {DM_MAX_CONTENT_LENGTH}
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
