'use client';

import { MessageSquare, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import {
  OPEN_DIRECT_MESSAGE_EVENT,
  type OpenDirectMessageDetail,
} from '@/lib/direct-messages';
import { useBrowserAuthInfo } from '@/hooks/useAuthState';
import { useDirectMessages } from '@/hooks/useDirectMessages';

import DirectMessageModal from './DirectMessageModal';

interface HeaderDirectMessagesProps {
  guest?: boolean;
  variant?: 'light' | 'dark' | 'hero';
  showLabel?: boolean;
}

export default function HeaderDirectMessages({
  guest = false,
  variant = 'light',
  showLabel = false,
}: HeaderDirectMessagesProps) {
  const authInfo = useBrowserAuthInfo({ disabled: guest });
  const enabled = !guest && Boolean(authInfo?.username);
  const [isOpen, setIsOpen] = useState(false);
  const [activePeer, setActivePeer] = useState<string | null>(null);

  const {
    me,
    unreadTotal,
    onlineUsers,
    threads,
    activeMessages,
    loading,
    loadingThread,
    error,
    incomingToast,
    sendMessage,
    markAllRead,
    deleteThread,
    dismissToast,
    clearPeerUnreadLocally,
    refresh,
  } = useDirectMessages({
    enabled,
    isOpen,
    activePeer,
  });

  const handleSelectPeer = useCallback(
    (peer: string | null) => {
      setActivePeer(peer);
      if (peer) {
        clearPeerUnreadLocally(peer);
      }
    },
    [clearPeerUnreadLocally],
  );

  useEffect(() => {
    if (!enabled) return undefined;
    const handleOpenEvent = (event: Event) => {
      const detail = (event as CustomEvent<OpenDirectMessageDetail>).detail;
      const targetPeer =
        detail?.peer && detail.peer !== authInfo?.username ? detail.peer : null;
      if (targetPeer) {
        handleSelectPeer(targetPeer);
      }
      setIsOpen(true);
    };
    window.addEventListener(OPEN_DIRECT_MESSAGE_EVENT, handleOpenEvent);
    return () => {
      window.removeEventListener(OPEN_DIRECT_MESSAGE_EVENT, handleOpenEvent);
    };
  }, [authInfo?.username, enabled, handleSelectPeer]);

  if (!enabled) {
    return null;
  }

  const buttonClass =
    variant === 'dark'
      ? 'relative flex flex-col items-center justify-center rounded px-2 py-1 text-white/70 transition-colors hover:text-white'
      : variant === 'hero'
        ? 'relative flex h-8 w-8 items-center justify-center rounded text-[#5c626c] transition-colors hover:text-[#009940] dark:text-white/75 dark:hover:text-white'
        : 'relative flex h-8 w-8 items-center justify-center rounded text-[#5c626c] transition-colors hover:text-[#009940] dark:text-[#9aa0ab] dark:hover:text-[#00d157]';

  const badgeLabel = unreadTotal > 99 ? '99+' : String(unreadTotal);

  return (
    <>
      <button
        type='button'
        onClick={() => setIsOpen(true)}
        title='站内私信'
        aria-label={unreadTotal > 0 ? `私信（${badgeLabel} 条未读）` : '私信'}
        aria-haspopup='dialog'
        className={buttonClass}
      >
        <MessageSquare className='h-[18px] w-[18px]' />
        {showLabel && <span className='text-[10px] leading-none'>私信</span>}
        {unreadTotal > 0 && (
          <span className='absolute -right-0.5 -top-0.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-[#fa5555] px-1 text-[10px] font-bold leading-4 text-white shadow'>
            {badgeLabel}
          </span>
        )}
      </button>

      {incomingToast &&
        !(isOpen && activePeer === incomingToast.peer) &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role='status'
            aria-live='polite'
            className='fixed right-4 top-20 z-[850] flex w-80 max-w-[calc(100vw-2rem)] items-start gap-2.5 rounded-xl border border-gray-200/90 bg-white/95 p-3 shadow-xl backdrop-blur-md dark:border-[#2e313a] dark:bg-[#1a1c22]/95'
          >
            <div className='flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#00b84d]/15 text-[#009940] dark:text-[#57e07a]'>
              <MessageSquare className='h-4 w-4' />
            </div>
            <div className='min-w-0 flex-1'>
              <div className='truncate text-xs font-semibold text-gray-900 dark:text-gray-100'>
                来自 {incomingToast.peer} 的新私信
              </div>
              <p className='mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400'>
                {incomingToast.preview}
              </p>
              <button
                type='button'
                onClick={() => {
                  const targetPeer = incomingToast.peer;
                  dismissToast();
                  handleSelectPeer(targetPeer);
                  setIsOpen(true);
                }}
                className='mt-1.5 inline-flex items-center rounded-full bg-[#00b84d] px-2.5 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-[#009940]'
              >
                立即回复
              </button>
            </div>
            <button
              type='button'
              onClick={dismissToast}
              aria-label='忽略提醒'
              className='rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-white/10 dark:hover:text-gray-200'
            >
              <X className='h-3.5 w-3.5' />
            </button>
          </div>,
          document.body,
        )}

      <DirectMessageModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        me={me || authInfo?.username || ''}
        activePeer={activePeer}
        onSelectPeer={handleSelectPeer}
        threads={threads}
        onlineUsers={onlineUsers}
        messages={activeMessages}
        unreadTotal={unreadTotal}
        loading={loading}
        loadingThread={loadingThread}
        error={error}
        onRefresh={() => void refresh()}
        onMarkAllRead={() => void markAllRead()}
        onDeleteThread={(peer) => void deleteThread(peer)}
        onSendMessage={sendMessage}
      />
    </>
  );
}
