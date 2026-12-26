export const DM_HEARTBEAT_INTERVAL_MS = 2 * 60 * 1000;
export const DM_ONLINE_WINDOW_MS = 3 * 60 * 1000;
export const DM_PRESENCE_STALE_MS = 10 * 60 * 1000;
export const DM_PRESENCE_TTL_SECONDS = 600;
export const DM_TTL_SECONDS = 7 * 24 * 60 * 60;
export const DM_MAX_MESSAGES_PER_THREAD = 100;
export const DM_MAX_THREADS_PER_USER = 50;
export const DM_MAX_CONTENT_LENGTH = 500;
export const DM_MAX_QUOTE_LENGTH = 80;
export const DM_MAX_USERNAME_LENGTH = 64;

export const OPEN_DIRECT_MESSAGE_EVENT = 'klmtv:open-direct-message';

export interface DirectMessageReplyQuote {
  id: string;
  from: string;
  content: string;
}

export interface DirectMessage {
  id: string;
  from: string;
  to: string;
  content: string;
  createdAt: number;
  replyTo?: DirectMessageReplyQuote;
}

export interface DirectMessageThreadSummary {
  peer: string;
  lastMessage: string;
  lastSender: string;
  updatedAt: number;
  unreadCount: number;
  online: boolean;
  lastSeen?: number;
}

export interface OnlineUserPresence {
  username: string;
  lastSeen: number;
}

export interface DirectMessageInboxSnapshot {
  me: string;
  unreadTotal: number;
  onlineUsers: OnlineUserPresence[];
  threads: DirectMessageThreadSummary[];
  activePeer?: string;
  messages?: DirectMessage[];
  lite?: boolean;
}

export interface OpenDirectMessageDetail {
  peer?: string;
}

export function openDirectMessageModal(peer?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<OpenDirectMessageDetail>(OPEN_DIRECT_MESSAGE_EVENT, {
      detail: peer ? { peer } : {},
    }),
  );
}
