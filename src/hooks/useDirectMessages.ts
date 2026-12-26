'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type {
  DirectMessage,
  DirectMessageInboxSnapshot,
  DirectMessageReplyQuote,
  DirectMessageThreadSummary,
  OnlineUserPresence,
} from '@/lib/direct-messages';

// 私信轮询只用于提醒和在线状态，不需要按播放器级别的频率访问核心库。
// 关闭弹窗时进一步放宽间隔，打开弹窗时保留可接受的消息延迟。
const CLOSED_POLL_INTERVAL_MS = 90_000;
const OPEN_POLL_INTERVAL_MS = 15_000;
const INITIAL_SYNC_DELAY_MS = 600;
const USER_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const TOAST_AUTO_DISMISS_MS = 8_000;
const ACTIVITY_EVENTS = [
  'pointerdown',
  'keydown',
  'scroll',
  'touchstart',
] as const;

export interface IncomingDirectMessageToast {
  peer: string;
  preview: string;
  updatedAt: number;
}

interface UseDirectMessagesOptions {
  enabled: boolean;
  isOpen: boolean;
  activePeer: string | null;
}

export function useDirectMessages({
  enabled,
  isOpen,
  activePeer,
}: UseDirectMessagesOptions) {
  const [me, setMe] = useState<string>('');
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [onlineUsers, setOnlineUsers] = useState<OnlineUserPresence[]>([]);
  const [threads, setThreads] = useState<DirectMessageThreadSummary[]>([]);
  const [messagesByPeer, setMessagesByPeer] = useState<
    Record<string, DirectMessage[]>
  >({});
  const [loading, setLoading] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [incomingToast, setIncomingToast] =
    useState<IncomingDirectMessageToast | null>(null);

  const isOpenRef = useRef(isOpen);
  const activePeerRef = useRef(activePeer);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const pendingResyncRef = useRef(false);
  const baselineReadyRef = useRef(false);
  const seenUpdatedAtRef = useRef<Map<string, number>>(new Map());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivityAtRef = useRef<number>(0);
  const idlePausedRef = useRef(false);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    activePeerRef.current = activePeer;
  }, [activePeer]);

  const clearToastTimer = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const dismissToast = useCallback(() => {
    clearToastTimer();
    setIncomingToast(null);
  }, [clearToastTimer]);

  const showToast = useCallback(
    (toast: IncomingDirectMessageToast) => {
      clearToastTimer();
      setIncomingToast(toast);
      toastTimerRef.current = setTimeout(() => {
        toastTimerRef.current = null;
        if (mountedRef.current) {
          setIncomingToast(null);
        }
      }, TOAST_AUTO_DISMISS_MS);
    },
    [clearToastTimer],
  );

  const applySnapshot = useCallback(
    (snapshot: DirectMessageInboxSnapshot, requestedPeer?: string) => {
      setMe(snapshot.me || '');
      const isLiteSnapshot = Boolean(snapshot.lite);
      if (!isLiteSnapshot) {
        setOnlineUsers(
          Array.isArray(snapshot.onlineUsers) ? snapshot.onlineUsers : [],
        );
      }

      const nextThreads = Array.isArray(snapshot.threads)
        ? snapshot.threads
        : [];
      const nextUnreadTotal =
        typeof snapshot.unreadTotal === 'number'
          ? snapshot.unreadTotal
          : nextThreads.reduce((sum, item) => sum + item.unreadCount, 0);

      if (isLiteSnapshot && nextUnreadTotal === 0 && nextThreads.length === 0) {
        setThreads((prev) =>
          prev.some((item) => item.unreadCount > 0)
            ? prev.map((item) => ({ ...item, unreadCount: 0 }))
            : prev,
        );
        setUnreadTotal(0);
      } else if (isLiteSnapshot) {
        setThreads((prev) => {
          const prevOnline = new Map(
            prev.map((item) => [item.peer, item.online]),
          );
          return nextThreads.map((item) => ({
            ...item,
            online: prevOnline.get(item.peer) ?? item.online,
          }));
        });
        setUnreadTotal(nextUnreadTotal);
      } else {
        setThreads(nextThreads);
        setUnreadTotal(nextUnreadTotal);
      }

      if (snapshot.activePeer && Array.isArray(snapshot.messages)) {
        const peerKey = snapshot.activePeer;
        const nextMessages = snapshot.messages;
        setMessagesByPeer((prev) => ({
          ...prev,
          [peerKey]: nextMessages,
        }));
      }

      // 首次成功同步建立各会话时间戳基线，避免一进页面就弹出历史未读气泡
      if (!baselineReadyRef.current) {
        const nextSeen = new Map<string, number>();
        for (const thread of nextThreads) {
          nextSeen.set(thread.peer, thread.updatedAt);
        }
        seenUpdatedAtRef.current = nextSeen;
        baselineReadyRef.current = true;
        return;
      }

      let newestIncoming: IncomingDirectMessageToast | null = null;
      const openPeer =
        isOpenRef.current && activePeerRef.current
          ? activePeerRef.current
          : null;

      for (const thread of nextThreads) {
        const prevSeen = seenUpdatedAtRef.current.get(thread.peer) ?? 0;
        const isCurrentlyViewing =
          openPeer === thread.peer || requestedPeer === thread.peer;
        if (
          !isCurrentlyViewing &&
          thread.unreadCount > 0 &&
          thread.lastSender === thread.peer &&
          thread.updatedAt > prevSeen
        ) {
          if (!newestIncoming || thread.updatedAt > newestIncoming.updatedAt) {
            newestIncoming = {
              peer: thread.peer,
              preview: thread.lastMessage,
              updatedAt: thread.updatedAt,
            };
          }
        }
        seenUpdatedAtRef.current.set(
          thread.peer,
          Math.max(prevSeen, thread.updatedAt),
        );
      }

      if (newestIncoming) {
        showToast(newestIncoming);
      }
    },
    [showToast],
  );

  const syncInbox = useCallback(
    async (options?: {
      peer?: string | null;
      silent?: boolean;
      lite?: boolean;
    }) => {
      if (!enabled) return;
      if (inFlightRef.current) {
        pendingResyncRef.current = true;
        return;
      }
      inFlightRef.current = true;

      const isInitialSilent = Boolean(options?.silent);
      const initialPeer = options?.peer;
      const initialLite = options?.lite;
      let runCount = 0;

      try {
        do {
          pendingResyncRef.current = false;
          const requestedPeer =
            runCount === 0 && initialPeer !== undefined
              ? initialPeer || undefined
              : isOpenRef.current && activePeerRef.current
                ? activePeerRef.current
                : undefined;
          const useLite =
            !requestedPeer &&
            !isOpenRef.current &&
            (runCount === 0 ? initialLite !== false : true);
          const silent = runCount > 0 || isInitialSilent;
          runCount += 1;

          if (!silent) {
            if (requestedPeer) {
              setLoadingThread(true);
            } else {
              setLoading(true);
            }
          }

          const url = requestedPeer
            ? `/api/messages?peer=${encodeURIComponent(requestedPeer)}`
            : useLite
              ? '/api/messages?mode=lite'
              : '/api/messages';
          const response = await fetch(url, { cache: 'no-store' });
          if (!mountedRef.current) return;
          if (!response.ok || response.status === 204) {
            if (!silent && response.status >= 400 && response.status !== 401) {
              const payload = (await response.json().catch(() => null)) as {
                error?: string;
              } | null;
              setError(payload?.error || '加载私信失败');
            }
            continue;
          }
          const snapshot =
            (await response.json()) as DirectMessageInboxSnapshot;
          if (
            !mountedRef.current ||
            !snapshot ||
            typeof snapshot !== 'object'
          ) {
            continue;
          }
          applySnapshot(snapshot, requestedPeer);
          setError(null);
        } while (pendingResyncRef.current && mountedRef.current);
      } catch {
        if (mountedRef.current && !isInitialSilent) {
          setError('网络异常，无法同步私信');
        }
      } finally {
        inFlightRef.current = false;
        pendingResyncRef.current = false;
        if (mountedRef.current) {
          setLoading(false);
          setLoadingThread(false);
        }
      }
    },
    [applySnapshot, enabled],
  );

  // 未登录/访客态不发请求、不注册轮询
  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) {
      baselineReadyRef.current = false;
      seenUpdatedAtRef.current.clear();
      clearToastTimer();
      return () => {
        mountedRef.current = false;
      };
    }

    lastActivityAtRef.current = Date.now();
    idlePausedRef.current = false;

    const intervalMs = isOpen ? OPEN_POLL_INTERVAL_MS : CLOSED_POLL_INTERVAL_MS;
    let initialTimer: ReturnType<typeof setTimeout> | null = null;

    if (isOpen) {
      void syncInbox({
        peer: activePeer,
        silent: baselineReadyRef.current,
        lite: false,
      });
    } else if (!baselineReadyRef.current) {
      initialTimer = setTimeout(() => {
        initialTimer = null;
        if (mountedRef.current && document.visibilityState === 'visible') {
          void syncInbox({ silent: true, lite: true });
        }
      }, INITIAL_SYNC_DELAY_MS);
    }

    const pollTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      // 弹窗关闭且连续 5 分钟无用户交互时暂停轮询，避免挂机消耗 Upstash 额度
      if (
        !isOpenRef.current &&
        Date.now() - lastActivityAtRef.current >= USER_IDLE_TIMEOUT_MS
      ) {
        idlePausedRef.current = true;
        return;
      }
      void syncInbox({
        peer: isOpenRef.current ? activePeerRef.current : null,
        silent: true,
        lite: !isOpenRef.current,
      });
    }, intervalMs);

    const handleUserActivity = () => {
      lastActivityAtRef.current = Date.now();
      if (idlePausedRef.current) {
        idlePausedRef.current = false;
        if (document.visibilityState === 'visible') {
          void syncInbox({
            peer: isOpenRef.current ? activePeerRef.current : null,
            silent: true,
            lite: !isOpenRef.current,
          });
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        lastActivityAtRef.current = Date.now();
        idlePausedRef.current = false;
        void syncInbox({
          peer: isOpenRef.current ? activePeerRef.current : null,
          silent: true,
          lite: !isOpenRef.current,
        });
      }
    };

    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, handleUserActivity, { passive: true });
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      mountedRef.current = false;
      if (initialTimer) clearTimeout(initialTimer);
      clearInterval(pollTimer);
      clearToastTimer();
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, handleUserActivity);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activePeer, clearToastTimer, enabled, isOpen, syncInbox]);

  const sendMessage = useCallback(
    async (
      to: string,
      content: string,
      replyTo?: DirectMessageReplyQuote,
    ): Promise<{ ok: boolean; error?: string; message?: DirectMessage }> => {
      try {
        const response = await fetch('/api/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to,
            content,
            ...(replyTo ? { replyTo } : {}),
          }),
        });
        const payload = (await response.json().catch(() => null)) as {
          message?: DirectMessage;
          error?: string;
        } | null;

        if (!response.ok || !payload?.message) {
          return { ok: false, error: payload?.error || '发送失败，请重试' };
        }

        const sent = payload.message;
        seenUpdatedAtRef.current.set(to, sent.createdAt);

        setMessagesByPeer((prev) => {
          const existing = prev[to] ?? [];
          if (existing.some((item) => item.id === sent.id)) return prev;
          return { ...prev, [to]: [...existing, sent] };
        });

        setThreads((prev) => {
          const preview = sent.content.slice(0, 80);
          const existing = prev.find((item) => item.peer === to);
          const onlineMatch = onlineUsers.find((user) => user.username === to);
          const updatedThread: DirectMessageThreadSummary = existing
            ? {
                ...existing,
                lastMessage: preview,
                lastSender: sent.from,
                updatedAt: sent.createdAt,
                unreadCount: 0,
              }
            : {
                peer: to,
                lastMessage: preview,
                lastSender: sent.from,
                updatedAt: sent.createdAt,
                unreadCount: 0,
                online: Boolean(onlineMatch),
                ...(onlineMatch ? { lastSeen: onlineMatch.lastSeen } : {}),
              };
          const rest = prev.filter((item) => item.peer !== to);
          const next = [updatedThread, ...rest];
          setUnreadTotal(next.reduce((sum, item) => sum + item.unreadCount, 0));
          return next;
        });

        return { ok: true, message: sent };
      } catch {
        return { ok: false, error: '网络错误，发送失败' };
      }
    },
    [onlineUsers],
  );

  const markAllRead = useCallback(async () => {
    try {
      const response = await fetch('/api/messages', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!response.ok) return;
      setThreads((prev) => prev.map((item) => ({ ...item, unreadCount: 0 })));
      setUnreadTotal(0);
      dismissToast();
    } catch {
      // 下次轮询会重新对齐
    }
  }, [dismissToast]);

  const deleteThread = useCallback(async (peer: string) => {
    try {
      const response = await fetch(
        `/api/messages?peer=${encodeURIComponent(peer)}`,
        { method: 'DELETE' },
      );
      if (!response.ok) return;
      setThreads((prev) => {
        const next = prev.filter((item) => item.peer !== peer);
        setUnreadTotal(next.reduce((sum, item) => sum + item.unreadCount, 0));
        return next;
      });
      setMessagesByPeer((prev) => {
        const next = { ...prev };
        delete next[peer];
        return next;
      });
    } catch {
      // 忽略网络错误，用户可重试
    }
  }, []);

  const clearPeerUnreadLocally = useCallback(
    (peer: string) => {
      setThreads((prev) => {
        const target = prev.find((item) => item.peer === peer);
        if (!target || target.unreadCount === 0) return prev;
        const next = prev.map((item) =>
          item.peer === peer ? { ...item, unreadCount: 0 } : item,
        );
        setUnreadTotal(next.reduce((sum, item) => sum + item.unreadCount, 0));
        return next;
      });
      if (incomingToast?.peer === peer) {
        dismissToast();
      }
    },
    [dismissToast, incomingToast?.peer],
  );

  return {
    me,
    unreadTotal,
    onlineUsers,
    threads,
    activeMessages: activePeer ? (messagesByPeer[activePeer] ?? []) : [],
    loading,
    loadingThread,
    error,
    incomingToast,
    sendMessage,
    markAllRead,
    deleteThread,
    dismissToast,
    clearPeerUnreadLocally,
    refresh: () => syncInbox({ peer: isOpen ? activePeer : null }),
  };
}
