/** @jest-environment node */
import { NextRequest, NextResponse } from 'next/server';

import { db } from '@/lib/db';
import { resetRateLimit } from '@/lib/rate-limit';
import { checkSharedRateLimit } from '@/lib/rate-limit.server';
import { requireActiveUser } from '@/lib/user-access';

import { DELETE, GET, PATCH, POST } from './route';

jest.mock('@/lib/db', () => ({
  db: {
    syncDirectMessageInbox: jest.fn(),
    sendDirectMessage: jest.fn(),
    markDirectMessagesRead: jest.fn(),
    deleteDirectMessageThread: jest.fn(),
    removeDirectMessagePresence: jest.fn(),
    checkUserExist: jest.fn(),
  },
}));

jest.mock('@/lib/rate-limit.server', () => ({
  checkSharedRateLimit: jest.fn(),
}));

jest.mock('@/lib/user-access', () => ({
  requireActiveUser: jest.fn(),
}));

const mockUsers = [
  { username: 'alice', role: 'user' as const },
  { username: 'bob', role: 'user' as const },
  { username: 'banned_guy', role: 'user' as const, banned: true },
];

function mockAuthenticated(username = 'alice') {
  jest.mocked(requireActiveUser).mockResolvedValue({
    authInfo: { username, role: 'user', timestamp: Date.now() },
    resolved: {
      role: 'user',
      config: { UserConfig: { Users: mockUsers } } as never,
    },
  });
}

describe('/api/messages', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetRateLimit('dm:read:alice', 'dm:send:local:alice', 'dm:mut:alice');
    jest.mocked(checkSharedRateLimit).mockResolvedValue({
      allowed: true,
      retryAfterSeconds: 0,
    });
  });

  it('未登录请求返回 401', async () => {
    jest.mocked(requireActiveUser).mockResolvedValue({
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    const res = await GET(new NextRequest('http://localhost/api/messages'));
    expect(res.status).toBe(401);
  });

  it('GET 同步在线列表与会话消息，并过滤自身与封禁目标', async () => {
    mockAuthenticated('alice');
    jest.mocked(db.syncDirectMessageInbox).mockResolvedValue({
      me: 'alice',
      unreadTotal: 0,
      onlineUsers: [{ username: 'bob', lastSeen: 1000 }],
      threads: [],
      activePeer: 'bob',
      messages: [],
    });

    const res = await GET(
      new NextRequest('http://localhost/api/messages?peer=bob'),
    );
    expect(res.status).toBe(200);
    expect(db.syncDirectMessageInbox).toHaveBeenCalledWith({
      username: 'alice',
      peer: 'bob',
      bannedUsers: new Set(['banned_guy']),
    });

    await GET(new NextRequest('http://localhost/api/messages?peer=banned_guy'));
    expect(db.syncDirectMessageInbox).toHaveBeenLastCalledWith({
      username: 'alice',
      peer: undefined,
      bannedUsers: new Set(['banned_guy']),
    });

    await GET(new NextRequest('http://localhost/api/messages?mode=lite'));
    expect(db.syncDirectMessageInbox).toHaveBeenLastCalledWith({
      username: 'alice',
      peer: undefined,
      bannedUsers: new Set(['banned_guy']),
      lite: true,
    });
    // 读接口走进程内存限流，不消耗远程 Upstash Lua 命令
    expect(checkSharedRateLimit).not.toHaveBeenCalled();
  });

  it('POST 校验自己发给自己、空内容、超长、封禁目标、不存在目标与限流', async () => {
    mockAuthenticated('alice');

    const selfRes = await POST(
      new NextRequest('http://localhost/api/messages', {
        method: 'POST',
        body: JSON.stringify({ to: 'alice', content: 'hi' }),
      }),
    );
    expect(selfRes.status).toBe(400);

    const emptyRes = await POST(
      new NextRequest('http://localhost/api/messages', {
        method: 'POST',
        body: JSON.stringify({ to: 'bob', content: '   ' }),
      }),
    );
    expect(emptyRes.status).toBe(400);

    const longRes = await POST(
      new NextRequest('http://localhost/api/messages', {
        method: 'POST',
        body: JSON.stringify({ to: 'bob', content: 'a'.repeat(501) }),
      }),
    );
    expect(longRes.status).toBe(400);

    const bannedRes = await POST(
      new NextRequest('http://localhost/api/messages', {
        method: 'POST',
        body: JSON.stringify({ to: 'banned_guy', content: 'hi' }),
      }),
    );
    expect(bannedRes.status).toBe(403);

    jest.mocked(db.checkUserExist).mockResolvedValue(false);
    const missingRes = await POST(
      new NextRequest('http://localhost/api/messages', {
        method: 'POST',
        body: JSON.stringify({ to: 'ghost', content: 'hi' }),
      }),
    );
    expect(missingRes.status).toBe(404);

    jest.mocked(checkSharedRateLimit).mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 12,
    });
    const limitRes = await POST(
      new NextRequest('http://localhost/api/messages', {
        method: 'POST',
        body: JSON.stringify({ to: 'bob', content: 'hi' }),
      }),
    );
    expect(limitRes.status).toBe(429);
    expect(limitRes.headers.get('Retry-After')).toBe('12');
  });

  it('POST 正常发送并带 replyTo 引用回复返回 201', async () => {
    mockAuthenticated('alice');
    const created = {
      id: 'msg-1',
      from: 'alice',
      to: 'bob',
      content: '好啊！',
      createdAt: 123456,
      replyTo: { id: 'msg-0', from: 'bob', content: '去看电影？' },
    };
    jest.mocked(db.sendDirectMessage).mockResolvedValue(created);

    const res = await POST(
      new NextRequest('http://localhost/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          to: 'bob',
          content: '好啊！',
          replyTo: { id: 'msg-0', from: 'bob', content: '去看电影？' },
        }),
      }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ message: created });
    expect(db.sendDirectMessage).toHaveBeenCalledWith({
      from: 'alice',
      to: 'bob',
      content: '好啊！',
      replyTo: { id: 'msg-0', from: 'bob', content: '去看电影？' },
    });
  });

  it('PATCH 标记已读，DELETE 支持退出清理在线状态与移除会话', async () => {
    mockAuthenticated('alice');

    const patchRes = await PATCH(
      new NextRequest('http://localhost/api/messages', {
        method: 'PATCH',
        body: JSON.stringify({ peer: 'bob' }),
      }),
    );
    expect(patchRes.status).toBe(200);
    expect(db.markDirectMessagesRead).toHaveBeenCalledWith('alice', 'bob');

    const presenceRes = await DELETE(
      new NextRequest('http://localhost/api/messages?presence=1', {
        method: 'DELETE',
      }),
    );
    expect(presenceRes.status).toBe(200);
    expect(db.removeDirectMessagePresence).toHaveBeenCalledWith('alice');

    const threadRes = await DELETE(
      new NextRequest('http://localhost/api/messages?peer=bob', {
        method: 'DELETE',
      }),
    );
    expect(threadRes.status).toBe(200);
    expect(db.deleteDirectMessageThread).toHaveBeenCalledWith('alice', 'bob');

    const invalidDelRes = await DELETE(
      new NextRequest('http://localhost/api/messages', {
        method: 'DELETE',
      }),
    );
    expect(invalidDelRes.status).toBe(400);
  });
});
