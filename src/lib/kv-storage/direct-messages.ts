import {
  type DirectMessage,
  type DirectMessageInboxSnapshot,
  type DirectMessageReplyQuote,
  type DirectMessageThreadSummary,
  DM_HEARTBEAT_INTERVAL_MS,
  DM_MAX_MESSAGES_PER_THREAD,
  DM_MAX_THREADS_PER_USER,
  DM_ONLINE_WINDOW_MS,
  DM_PRESENCE_STALE_MS,
  DM_PRESENCE_TTL_SECONDS,
  DM_TTL_SECONDS,
  type OnlineUserPresence,
} from '../direct-messages';
import type { KvPipeline } from '../kv-storage-base.db';
import { decodeHashValue } from '../storage-shared';

export const DM_PRESENCE_KEY = 'dm:presence';

export function dmThreadsKey(username: string): string {
  return `dm:threads:${encodeURIComponent(username)}`;
}

export function dmUnreadKey(username: string): string {
  return `dm:unread:${encodeURIComponent(username)}`;
}

export function dmThreadMessagesKey(u1: string, u2: string): string {
  const [a, b] = [u1, u2].sort();
  return `dm:msgs:${encodeURIComponent(a)}:${encodeURIComponent(b)}`;
}

export function dmUserMessageKeysKey(username: string): string {
  return `dm:msgkeys:${encodeURIComponent(username)}`;
}

interface StoredThreadSummary {
  peer: string;
  lastMessage: string;
  lastSender: string;
  updatedAt: number;
}

const DM_PRESENCE_EXPIRE_INTERVAL_MS = 3 * 60 * 1000;
const MAX_PRESENCE_THROTTLE_KEYS = 2000;
const lastPresenceWriteAt = new Map<string, number>();
let lastPresenceExpireAt = 0;

export function resetDirectMessagePresenceThrottle(): void {
  lastPresenceWriteAt.clear();
  lastPresenceExpireAt = 0;
}

function planPresenceTouch(
  username: string,
  now: number,
): { writePresence: boolean; expirePresence: boolean } {
  const prevWrite = lastPresenceWriteAt.get(username);
  const writePresence =
    prevWrite === undefined ||
    now < prevWrite ||
    now - prevWrite >= DM_HEARTBEAT_INTERVAL_MS;
  const expirePresence =
    writePresence &&
    (lastPresenceExpireAt === 0 ||
      now < lastPresenceExpireAt ||
      now - lastPresenceExpireAt >= DM_PRESENCE_EXPIRE_INTERVAL_MS);
  return { writePresence, expirePresence };
}

function commitPresenceTouch(
  username: string,
  now: number,
  writePresence: boolean,
  expirePresence: boolean,
): void {
  if (!writePresence) return;
  if (
    !lastPresenceWriteAt.has(username) &&
    lastPresenceWriteAt.size >= MAX_PRESENCE_THROTTLE_KEYS
  ) {
    const oldestKey = lastPresenceWriteAt.keys().next().value;
    if (oldestKey !== undefined) {
      lastPresenceWriteAt.delete(oldestKey);
    }
  }
  lastPresenceWriteAt.set(username, now);
  if (expirePresence) {
    lastPresenceExpireAt = now;
  }
}

export interface KvDirectMessageOps {
  kvDel: (keys: string | string[]) => Promise<number>;
  kvHDel: (key: string, field: string) => Promise<void>;
  kvHGetAll: (key: string) => Promise<Record<string, unknown> | null>;
  kvSMembers: (key: string) => Promise<string[]>;
  kvLRange: (key: string, start: number, stop: number) => Promise<unknown[]>;
  kvPipeline: <T = unknown>(queue: (pipe: KvPipeline) => void) => Promise<T[]>;
  kvTransaction: <T = unknown>(
    queue: (pipe: KvPipeline) => void,
  ) => Promise<T[]>;
  parseStoredObject: <T>(value: unknown) => T | null;
}

function asHashRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function isValidThreadSummary(value: unknown): value is StoredThreadSummary {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<StoredThreadSummary>;
  return (
    typeof item.peer === 'string' &&
    item.peer.length > 0 &&
    typeof item.lastMessage === 'string' &&
    typeof item.lastSender === 'string' &&
    typeof item.updatedAt === 'number' &&
    Number.isFinite(item.updatedAt)
  );
}

function isValidDirectMessage(value: unknown): value is DirectMessage {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<DirectMessage>;
  if (
    typeof item.id !== 'string' ||
    !item.id ||
    typeof item.from !== 'string' ||
    !item.from ||
    typeof item.to !== 'string' ||
    !item.to ||
    typeof item.content !== 'string' ||
    typeof item.createdAt !== 'number' ||
    !Number.isFinite(item.createdAt)
  ) {
    return false;
  }
  if (item.replyTo !== undefined) {
    if (
      !item.replyTo ||
      typeof item.replyTo !== 'object' ||
      typeof item.replyTo.id !== 'string' ||
      typeof item.replyTo.from !== 'string' ||
      typeof item.replyTo.content !== 'string'
    ) {
      return false;
    }
  }
  return true;
}

export async function syncKvDirectMessageInbox(
  ops: KvDirectMessageOps,
  params: {
    username: string;
    peer?: string;
    now?: number;
    bannedUsers?: Set<string>;
    lite?: boolean;
  },
): Promise<DirectMessageInboxSnapshot> {
  const { username, now = Date.now(), bannedUsers } = params;
  const activePeer =
    params.peer && params.peer !== username && !bannedUsers?.has(params.peer)
      ? params.peer
      : undefined;
  const isLite = Boolean(params.lite && !activePeer);

  const threadsKey = dmThreadsKey(username);
  const unreadKey = dmUnreadKey(username);
  const { writePresence, expirePresence } = planPresenceTouch(username, now);
  const presenceCommandCount =
    (writePresence ? 1 : 0) + (expirePresence ? 1 : 0);

  // 轻量模式（弹窗关闭时的后台轮询）：跳过在线列表读取；无未读时不读会话列表，常态仅 1 条 HGETALL
  if (isLite) {
    let rawUnread: Record<string, unknown>;
    if (writePresence) {
      const results = await ops.kvPipeline<unknown>((pipe) => {
        pipe.hSet(DM_PRESENCE_KEY, username, String(now));
        if (expirePresence) {
          pipe.expire(DM_PRESENCE_KEY, DM_PRESENCE_TTL_SECONDS);
        }
        pipe.hGetAll(unreadKey);
      });
      commitPresenceTouch(username, now, writePresence, expirePresence);
      rawUnread = asHashRecord(results?.[presenceCommandCount]);
    } else {
      rawUnread = asHashRecord(await ops.kvHGetAll(unreadKey));
    }

    const hasUnread = Object.entries(rawUnread).some(([peer, rawVal]) => {
      if (peer === username || bannedUsers?.has(peer)) return false;
      return Math.max(0, Math.floor(Number(decodeHashValue(rawVal)) || 0)) > 0;
    });

    if (!hasUnread) {
      return {
        me: username,
        unreadTotal: 0,
        onlineUsers: [],
        threads: [],
        lite: true,
      };
    }

    const rawThreads = asHashRecord(await ops.kvHGetAll(threadsKey));
    const parsedThreads: StoredThreadSummary[] = [];
    for (const rawValue of Object.values(rawThreads)) {
      const parsed = ops.parseStoredObject<StoredThreadSummary>(rawValue);
      if (
        !isValidThreadSummary(parsed) ||
        parsed.peer === username ||
        bannedUsers?.has(parsed.peer)
      ) {
        continue;
      }
      parsedThreads.push(parsed);
    }
    parsedThreads.sort((a, b) => b.updatedAt - a.updatedAt);

    const threads: DirectMessageThreadSummary[] = parsedThreads
      .slice(0, DM_MAX_THREADS_PER_USER)
      .map((item) => {
        const unreadCount = Math.max(
          0,
          Math.floor(Number(decodeHashValue(rawUnread[item.peer])) || 0),
        );
        return {
          peer: item.peer,
          lastMessage: item.lastMessage,
          lastSender: item.lastSender,
          updatedAt: item.updatedAt,
          unreadCount,
          online: false,
        };
      });

    return {
      me: username,
      unreadTotal: threads.reduce((sum, item) => sum + item.unreadCount, 0),
      onlineUsers: [],
      threads,
      lite: true,
    };
  }

  // 打开具体会话时使用原子事务，把读取未读数与清零放在同一事务中。
  // 这样并发发送只能发生在事务之前或之后，不能在读和 HDEL 之间插入。
  const readPromise = (
    activePeer ? ops.kvTransaction : ops.kvPipeline
  )<unknown>((pipe) => {
    if (writePresence) {
      pipe.hSet(DM_PRESENCE_KEY, username, String(now));
      if (expirePresence) {
        pipe.expire(DM_PRESENCE_KEY, DM_PRESENCE_TTL_SECONDS);
      }
    }
    pipe.hGetAll(DM_PRESENCE_KEY).hGetAll(threadsKey).hGetAll(unreadKey);
    if (activePeer) {
      pipe.hDel(unreadKey, activePeer);
    }
  });

  const messagesPromise = activePeer
    ? ops.kvLRange(
        dmThreadMessagesKey(username, activePeer),
        0,
        DM_MAX_MESSAGES_PER_THREAD - 1,
      )
    : Promise.resolve(undefined);

  const [results, rawMessages] = await Promise.all([
    readPromise,
    messagesPromise,
  ]);
  commitPresenceTouch(username, now, writePresence, expirePresence);

  // 严格对应读取事务顺序：[hSet], [expire], hGetAll(presence), hGetAll(threads), hGetAll(unread), [hDel activePeer]
  const offset = presenceCommandCount;
  const rawPresence = asHashRecord(results?.[offset]);
  const rawThreads = asHashRecord(results?.[offset + 1]);
  const rawUnread = asHashRecord(results?.[offset + 2]);

  const presenceMap = new Map<string, number>();
  const stalePresenceFields: string[] = [];
  const onlineUsers: OnlineUserPresence[] = [];

  for (const [user, rawValue] of Object.entries(rawPresence)) {
    const ts = Number(decodeHashValue(rawValue));
    if (
      !Number.isFinite(ts) ||
      ts - now > 60_000 ||
      now - ts > DM_PRESENCE_STALE_MS
    ) {
      stalePresenceFields.push(user);
      continue;
    }
    presenceMap.set(user, ts);
    if (
      user !== username &&
      !bannedUsers?.has(user) &&
      ts <= now + 5_000 &&
      now - ts <= DM_ONLINE_WINDOW_MS
    ) {
      onlineUsers.push({ username: user, lastSeen: ts });
    }
  }

  onlineUsers.sort(
    (a, b) => b.lastSeen - a.lastSeen || a.username.localeCompare(b.username),
  );

  if (stalePresenceFields.length > 0) {
    void ops
      .kvPipeline((pipe) => {
        pipe.hDel(DM_PRESENCE_KEY, stalePresenceFields);
      })
      .catch(() => undefined);
  }

  const parsedThreads: StoredThreadSummary[] = [];
  const invalidThreadPeers: string[] = [];

  for (const [field, rawValue] of Object.entries(rawThreads)) {
    const parsed = ops.parseStoredObject<StoredThreadSummary>(rawValue);
    if (!isValidThreadSummary(parsed) || parsed.peer === username) {
      invalidThreadPeers.push(field);
      continue;
    }
    if (bannedUsers?.has(parsed.peer)) {
      continue;
    }
    parsedThreads.push(parsed);
  }

  parsedThreads.sort((a, b) => b.updatedAt - a.updatedAt);

  const overflowPeers = parsedThreads
    .slice(DM_MAX_THREADS_PER_USER)
    .map((item) => item.peer);
  const cleanupPeers = [...invalidThreadPeers, ...overflowPeers];
  if (cleanupPeers.length > 0) {
    void ops
      .kvPipeline((pipe) => {
        pipe.hDel(threadsKey, cleanupPeers).hDel(unreadKey, cleanupPeers);
      })
      .catch(() => undefined);
  }

  const threads: DirectMessageThreadSummary[] = parsedThreads
    .slice(0, DM_MAX_THREADS_PER_USER)
    .map((item) => {
      const lastSeen = presenceMap.get(item.peer);
      const online =
        lastSeen !== undefined &&
        lastSeen <= now + 5_000 &&
        now - lastSeen <= DM_ONLINE_WINDOW_MS;
      const unreadCount =
        item.peer === activePeer
          ? 0
          : Math.max(
              0,
              Math.floor(Number(decodeHashValue(rawUnread[item.peer])) || 0),
            );
      return {
        peer: item.peer,
        lastMessage: item.lastMessage,
        lastSender: item.lastSender,
        updatedAt: item.updatedAt,
        unreadCount,
        online,
        ...(lastSeen !== undefined ? { lastSeen } : {}),
      };
    });

  const unreadTotal = threads.reduce((sum, item) => sum + item.unreadCount, 0);

  let messages: DirectMessage[] | undefined;
  if (activePeer) {
    const parsed: DirectMessage[] = [];
    for (const rawItem of rawMessages ?? []) {
      const item = ops.parseStoredObject<DirectMessage>(rawItem);
      if (isValidDirectMessage(item)) {
        parsed.push(item);
      }
    }
    // 写入使用 LPUSH（最新在前），返回前反转为时间升序（旧在上、新在下）
    messages = parsed.reverse();
  }

  return {
    me: username,
    unreadTotal,
    onlineUsers,
    threads,
    ...(activePeer ? { activePeer, messages } : {}),
  };
}

export async function sendKvDirectMessage(
  ops: KvDirectMessageOps,
  params: {
    from: string;
    to: string;
    content: string;
    replyTo?: DirectMessageReplyQuote;
    now?: number;
  },
): Promise<DirectMessage> {
  const { from, to, content, replyTo, now = Date.now() } = params;
  const message: DirectMessage = {
    id: crypto.randomUUID(),
    from,
    to,
    content,
    createdAt: now,
    ...(replyTo ? { replyTo } : {}),
  };

  const preview = content.slice(0, 80);
  const senderSummary: StoredThreadSummary = {
    peer: to,
    lastMessage: preview,
    lastSender: from,
    updatedAt: now,
  };
  const recipientSummary: StoredThreadSummary = {
    peer: from,
    lastMessage: preview,
    lastSender: from,
    updatedAt: now,
  };

  const msgKey = dmThreadMessagesKey(from, to);
  const senderThreadsKey = dmThreadsKey(from);
  const recipientThreadsKey = dmThreadsKey(to);
  const senderUnreadKey = dmUnreadKey(from);
  const recipientUnreadKey = dmUnreadKey(to);
  const senderMessageKeysKey = dmUserMessageKeysKey(from);
  const recipientMessageKeysKey = dmUserMessageKeysKey(to);

  const { writePresence, expirePresence } = planPresenceTouch(from, now);

  await ops.kvPipeline((pipe) => {
    pipe
      .lPush(msgKey, JSON.stringify(message))
      .lTrim(msgKey, 0, DM_MAX_MESSAGES_PER_THREAD - 1)
      .expire(msgKey, DM_TTL_SECONDS)
      .sAdd(senderMessageKeysKey, msgKey)
      .expire(senderMessageKeysKey, DM_TTL_SECONDS)
      .sAdd(recipientMessageKeysKey, msgKey)
      .expire(recipientMessageKeysKey, DM_TTL_SECONDS)
      .hSet(senderThreadsKey, to, JSON.stringify(senderSummary))
      .expire(senderThreadsKey, DM_TTL_SECONDS)
      .hSet(recipientThreadsKey, from, JSON.stringify(recipientSummary))
      .expire(recipientThreadsKey, DM_TTL_SECONDS)
      .hIncrBy(recipientUnreadKey, from, 1)
      .expire(recipientUnreadKey, DM_TTL_SECONDS)
      .hDel(senderUnreadKey, to);
    if (writePresence) {
      pipe.hSet(DM_PRESENCE_KEY, from, String(now));
      if (expirePresence) {
        pipe.expire(DM_PRESENCE_KEY, DM_PRESENCE_TTL_SECONDS);
      }
    }
  });
  commitPresenceTouch(from, now, writePresence, expirePresence);

  return message;
}

export async function markKvDirectMessagesRead(
  ops: KvDirectMessageOps,
  username: string,
  peer?: string,
): Promise<void> {
  const unreadKey = dmUnreadKey(username);
  if (peer) {
    await ops.kvHDel(unreadKey, peer);
    return;
  }
  await ops.kvDel(unreadKey);
}

export async function deleteKvDirectMessageThread(
  ops: KvDirectMessageOps,
  username: string,
  peer: string,
): Promise<void> {
  await ops.kvPipeline((pipe) => {
    pipe.hDel(dmThreadsKey(username), peer).hDel(dmUnreadKey(username), peer);
  });
}

export async function removeKvDirectMessagePresence(
  ops: KvDirectMessageOps,
  username: string,
): Promise<void> {
  lastPresenceWriteAt.delete(username);
  await ops.kvHDel(DM_PRESENCE_KEY, username);
}
