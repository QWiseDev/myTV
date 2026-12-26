import { NextRequest, NextResponse } from 'next/server';

import { db } from '@/lib/db';
import {
  type DirectMessageReplyQuote,
  DM_MAX_CONTENT_LENGTH,
  DM_MAX_QUOTE_LENGTH,
  DM_MAX_USERNAME_LENGTH,
} from '@/lib/direct-messages';
import { consumeRateLimit } from '@/lib/rate-limit';
import { checkSharedRateLimit } from '@/lib/rate-limit.server';
import { markRequestScoped } from '@/lib/request-scope';
import { requireActiveUser } from '@/lib/user-access';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
};

const READ_RATE_LIMIT = 90;
const SEND_RATE_LIMIT = 20;
const MUTATION_RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60 * 1000;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function sanitizePeer(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > DM_MAX_USERNAME_LENGTH ||
    hasControlChars(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

function sanitizeReplyTo(
  raw: unknown,
  sender: string,
  recipient: string,
): DirectMessageReplyQuote | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    typeof obj.from !== 'string' ||
    typeof obj.content !== 'string'
  ) {
    return undefined;
  }
  const id = obj.id.trim().slice(0, 64);
  const from = obj.from.trim();
  const content = obj.content.trim().slice(0, DM_MAX_QUOTE_LENGTH);
  if (!id || !content || (from !== sender && from !== recipient)) {
    return undefined;
  }
  return { id, from, content };
}

function getBannedUsers(
  users: Array<{ username: string; banned?: boolean }>,
): Set<string> {
  const banned = new Set<string>();
  for (const user of users) {
    if (user.banned) {
      banned.add(user.username);
    }
  }
  return banned;
}

function rateLimitResponse(message: string, retryAfterSeconds: number) {
  return NextResponse.json(
    { error: message },
    {
      status: 429,
      headers: {
        ...NO_CACHE_HEADERS,
        'Retry-After': String(Math.max(1, retryAfterSeconds)),
      },
    },
  );
}

/**
 * GET /api/messages
 * 合一端点：刷新自身在线心跳，同时返回在线用户列表、会话摘要与未读数。
 * 携带 ?peer=<username> 时同时拉取该会话消息并在同一 Pipeline 清除未读数。
 */
export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const active = await requireActiveUser(request);
    if (active.response) return active.response;

    const username = active.authInfo.username;
    // 读接口改用进程内存限流，避免每次轮询额外消耗远程 Lua 限流命令
    const rate = consumeRateLimit(
      `dm:read:${username}`,
      READ_RATE_LIMIT,
      RATE_WINDOW_MS,
    );
    if (!rate.allowed) {
      return rateLimitResponse('请求过于频繁', rate.retryAfterSeconds);
    }

    const { searchParams } = new URL(request.url);
    const rawPeer = searchParams.get('peer');
    const bannedUsers = getBannedUsers(active.resolved.config.UserConfig.Users);
    const candidatePeer = sanitizePeer(rawPeer);
    const peer =
      candidatePeer &&
      candidatePeer !== username &&
      !bannedUsers.has(candidatePeer)
        ? candidatePeer
        : undefined;
    const lite = !peer && searchParams.get('mode') === 'lite';

    const snapshot = await db.syncDirectMessageInbox({
      username,
      peer,
      bannedUsers,
      ...(lite ? { lite: true } : {}),
    });

    return NextResponse.json(snapshot, {
      status: 200,
      headers: NO_CACHE_HEADERS,
    });
  } catch (error) {
    console.error('获取私信收件箱失败:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500, headers: NO_CACHE_HEADERS },
    );
  }
}

/**
 * POST /api/messages
 * 发送私信或回复已有消息。
 */
export async function POST(request: NextRequest) {
  try {
    const active = await requireActiveUser(request);
    if (active.response) return active.response;

    const sender = active.authInfo.username;
    const localRate = consumeRateLimit(
      `dm:send:local:${sender}`,
      SEND_RATE_LIMIT,
      RATE_WINDOW_MS,
    );
    if (!localRate.allowed) {
      return rateLimitResponse(
        '发送过于频繁，请稍后再试',
        localRate.retryAfterSeconds,
      );
    }
    const rate = await checkSharedRateLimit(
      `dm:send:${sender}`,
      SEND_RATE_LIMIT,
      RATE_WINDOW_MS,
    );
    if (!rate.allowed) {
      return rateLimitResponse(
        '发送过于频繁，请稍后再试',
        rate.retryAfterSeconds,
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON body' },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }

    const raw = body as Record<string, unknown>;
    const to = sanitizePeer(raw.to);
    if (!to) {
      return NextResponse.json(
        { error: '接收用户无效' },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }
    if (to === sender) {
      return NextResponse.json(
        { error: '不能给自己发送私信' },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }

    const content = typeof raw.content === 'string' ? raw.content.trim() : '';
    if (!content) {
      return NextResponse.json(
        { error: '私信内容不能为空' },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }
    if (content.length > DM_MAX_CONTENT_LENGTH) {
      return NextResponse.json(
        { error: `私信内容不能超过 ${DM_MAX_CONTENT_LENGTH} 字` },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }

    if (to !== process.env.USERNAME) {
      const configuredUser = active.resolved.config.UserConfig.Users.find(
        (user) => user.username === to,
      );
      if (configuredUser?.banned) {
        return NextResponse.json(
          { error: '目标用户已被封禁，无法接收私信' },
          { status: 403, headers: NO_CACHE_HEADERS },
        );
      }
      if (!configuredUser) {
        const exists = await db.checkUserExist(to);
        if (!exists) {
          return NextResponse.json(
            { error: '目标用户不存在' },
            { status: 404, headers: NO_CACHE_HEADERS },
          );
        }
      }
    }

    const replyTo = sanitizeReplyTo(raw.replyTo, sender, to);
    const message = await db.sendDirectMessage({
      from: sender,
      to,
      content,
      replyTo,
    });

    return NextResponse.json(
      { message },
      { status: 201, headers: NO_CACHE_HEADERS },
    );
  } catch (error) {
    console.error('发送私信失败:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500, headers: NO_CACHE_HEADERS },
    );
  }
}

/**
 * PATCH /api/messages
 * 标记指定会话或全部会话为已读。
 */
export async function PATCH(request: NextRequest) {
  try {
    const active = await requireActiveUser(request);
    if (active.response) return active.response;

    const username = active.authInfo.username;
    const mutRate = consumeRateLimit(
      `dm:mut:${username}`,
      MUTATION_RATE_LIMIT,
      RATE_WINDOW_MS,
    );
    if (!mutRate.allowed) {
      return rateLimitResponse('请求过于频繁', mutRate.retryAfterSeconds);
    }
    let peer: string | undefined;
    try {
      const body = (await request.json()) as { peer?: unknown } | null;
      peer = sanitizePeer(body?.peer);
    } catch {
      // 允许空请求体，表示全部已读
      peer = undefined;
    }

    await db.markDirectMessagesRead(username, peer);
    return NextResponse.json(
      { ok: true },
      { status: 200, headers: NO_CACHE_HEADERS },
    );
  } catch (error) {
    console.error('标记私信已读失败:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500, headers: NO_CACHE_HEADERS },
    );
  }
}

/**
 * DELETE /api/messages
 * ?presence=1：退出登录时主动清除在线心跳；
 * ?peer=<username>：从自己的会话列表移除该会话（不影响对方记录）。
 */
export async function DELETE(request: NextRequest) {
  try {
    const active = await requireActiveUser(request);
    if (active.response) return active.response;

    const username = active.authInfo.username;
    const mutRate = consumeRateLimit(
      `dm:mut:${username}`,
      MUTATION_RATE_LIMIT,
      RATE_WINDOW_MS,
    );
    if (!mutRate.allowed) {
      return rateLimitResponse('请求过于频繁', mutRate.retryAfterSeconds);
    }
    const { searchParams } = new URL(request.url);
    if (searchParams.get('presence') === '1') {
      await db.removeDirectMessagePresence(username);
      return NextResponse.json(
        { ok: true },
        { status: 200, headers: NO_CACHE_HEADERS },
      );
    }

    const peer = sanitizePeer(searchParams.get('peer'));
    if (!peer) {
      return NextResponse.json(
        { error: 'Invalid delete target' },
        { status: 400, headers: NO_CACHE_HEADERS },
      );
    }

    await db.deleteDirectMessageThread(username, peer);
    return NextResponse.json(
      { ok: true },
      { status: 200, headers: NO_CACHE_HEADERS },
    );
  } catch (error) {
    console.error('删除私信会话失败:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500, headers: NO_CACHE_HEADERS },
    );
  }
}
