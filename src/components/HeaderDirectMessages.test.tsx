import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';

import type {
  DirectMessage,
  DirectMessageInboxSnapshot,
} from '@/lib/direct-messages';

import HeaderDirectMessages from './HeaderDirectMessages';

function setAuthCookie(username = 'alice') {
  document.cookie = `user_auth=${encodeURIComponent(
    JSON.stringify({
      username,
      role: 'user',
      signature: 'sig',
      timestamp: Date.now(),
    }),
  )}; path=/`;
}

function clearAuthCookie() {
  document.cookie = 'user_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
}

describe('HeaderDirectMessages', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    clearAuthCookie();
    jest.useFakeTimers();
    Element.prototype.scrollIntoView = jest.fn();
  });

  afterEach(() => {
    clearAuthCookie();
    global.fetch = originalFetch;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('访客或未登录态不渲染入口且不发起任何请求', () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const { container } = render(<HeaderDirectMessages guest />);
    expect(container).toBeEmptyDOMElement();

    const { container: unauthContainer } = render(<HeaderDirectMessages />);
    expect(unauthContainer).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('支持查看在线用户并发送私信', async () => {
    setAuthCookie('alice');
    const now = Date.now();
    const sentMessage: DirectMessage = {
      id: 'm1',
      from: 'alice',
      to: 'bob',
      content: '嗨，在看什么剧？',
      createdAt: now,
    };

    const fetchMock = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'POST' && url === '/api/messages') {
          return Response.json({ message: sentMessage }, { status: 201 });
        }
        const snapshot: DirectMessageInboxSnapshot = {
          me: 'alice',
          unreadTotal: 0,
          onlineUsers: [{ username: 'bob', lastSeen: now }],
          threads: [],
          ...(url.includes('peer=bob')
            ? { activePeer: 'bob', messages: [] }
            : {}),
        };
        return Response.json(snapshot);
      },
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<HeaderDirectMessages />);

    fireEvent.click(screen.getByRole('button', { name: '私信' }));
    expect(
      await screen.findByRole('dialog', { name: '站内私信' }),
    ).toBeInTheDocument();

    // 无历史会话且存在在线用户时默认展示在线列表
    const onlineBobButton = await screen.findByRole('button', { name: /bob/i });
    fireEvent.click(onlineBobButton);

    const textarea = await screen.findByPlaceholderText(/发消息给 bob/);
    fireEvent.change(textarea, { target: { value: '嗨，在看什么剧？' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/messages',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ to: 'bob', content: '嗨，在看什么剧？' }),
        }),
      );
    });
    expect(await screen.findByText('嗨，在看什么剧？')).toBeInTheDocument();

    // 切回会话列表也能看到最新发送的摘要
    fireEvent.click(screen.getByRole('button', { name: '会话' }));
    expect(screen.getByText('我: 嗨，在看什么剧？')).toBeInTheDocument();
  });

  it('收到新私信时显示未读徽标和提醒气泡，点击立即回复可带引用回复', async () => {
    setAuthCookie('alice');
    const baseNow = Date.now();
    let pollCount = 0;

    const incomingMsg: DirectMessage = {
      id: 'incoming-1',
      from: 'bob',
      to: 'alice',
      content: '今晚看三体吗？',
      createdAt: baseNow + 20_000,
    };

    const replyMsg: DirectMessage = {
      id: 'reply-1',
      from: 'alice',
      to: 'bob',
      content: '安排上！',
      createdAt: baseNow + 25_000,
      replyTo: { id: 'incoming-1', from: 'bob', content: '今晚看三体吗？' },
    };

    const fetchMock = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'POST' && url === '/api/messages') {
          return Response.json({ message: replyMsg }, { status: 201 });
        }
        if (url.includes('peer=bob')) {
          return Response.json({
            me: 'alice',
            unreadTotal: 0,
            onlineUsers: [{ username: 'bob', lastSeen: baseNow + 20_000 }],
            threads: [
              {
                peer: 'bob',
                lastMessage: '今晚看三体吗？',
                lastSender: 'bob',
                updatedAt: baseNow + 20_000,
                unreadCount: 0,
                online: true,
                lastSeen: baseNow + 20_000,
              },
            ],
            activePeer: 'bob',
            messages: [incomingMsg],
          } satisfies DirectMessageInboxSnapshot);
        }

        pollCount += 1;
        if (pollCount === 1) {
          return Response.json({
            me: 'alice',
            unreadTotal: 0,
            onlineUsers: [],
            threads: [],
            lite: true,
          } satisfies DirectMessageInboxSnapshot);
        }

        return Response.json({
          me: 'alice',
          unreadTotal: 1,
          onlineUsers: [],
          lite: true,
          threads: [
            {
              peer: 'bob',
              lastMessage: '今晚看三体吗？',
              lastSender: 'bob',
              updatedAt: baseNow + 45_000,
              unreadCount: 1,
              online: false,
            },
          ],
        } satisfies DirectMessageInboxSnapshot);
      },
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });

    render(<HeaderDirectMessages />);

    // 首次延迟同步走轻量 mode=lite 建立基线
    await act(async () => {
      await jest.advanceTimersByTimeAsync(700);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/messages?mode=lite',
      expect.any(Object),
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    // 下一轮轻量轮询（45s）收到新私信
    await act(async () => {
      await jest.advanceTimersByTimeAsync(45_000);
    });
    expect(
      await screen.findByRole('button', { name: '私信（1 条未读）' }),
    ).toBeInTheDocument();
    expect(screen.getByText('来自 bob 的新私信')).toBeInTheDocument();

    // 点击「立即回复」进入会话，等待消息气泡及回复按钮渲染
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '立即回复' }));
    });
    const replyButton = await screen.findByRole('button', {
      name: '回复 bob 的消息',
    });

    // 点击消息气泡的「回复」带引用回复
    fireEvent.click(replyButton);
    expect(screen.getByText('正在回复 @bob：')).toBeInTheDocument();

    const textarea = screen.getByPlaceholderText(/发消息给 bob/);
    fireEvent.change(textarea, { target: { value: '安排上！' } });
    await act(async () => {
      fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/messages',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            to: 'bob',
            content: '安排上！',
            replyTo: {
              id: 'incoming-1',
              from: 'bob',
              content: '今晚看三体吗？',
            },
          }),
        }),
      );
    });
    expect(await screen.findByText('安排上！')).toBeInTheDocument();
    expect(screen.getByText('回复 @bob：')).toBeInTheDocument();
  });

  it('连续 5 分钟无操作后暂停后台轮询，产生交互后立即恢复同步', async () => {
    setAuthCookie('alice');
    const fetchMock = jest.fn(async () =>
      Response.json({
        me: 'alice',
        unreadTotal: 0,
        onlineUsers: [],
        threads: [],
        lite: true,
      } satisfies DirectMessageInboxSnapshot),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });

    render(<HeaderDirectMessages />);

    // 初始延迟同步
    await act(async () => {
      await jest.advanceTimersByTimeAsync(700);
    });
    const initialCalls = fetchMock.mock.calls.length;
    expect(initialCalls).toBe(1);

    // 推进 5 分钟进入闲置休眠
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    });
    const callsAtIdle = fetchMock.mock.calls.length;

    // 闲置后再过 3 分钟，不应再发任何轮询请求
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3 * 60 * 1000);
    });
    expect(fetchMock.mock.calls.length).toBe(callsAtIdle);

    // 用户发生交互后立即唤醒同步
    await act(async () => {
      fireEvent.pointerDown(window);
    });
    expect(fetchMock.mock.calls.length).toBe(callsAtIdle + 1);
  });
});
