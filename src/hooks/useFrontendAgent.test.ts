import { act, renderHook } from '@testing-library/react';

import {
  runFrontendAgent,
  type RunFrontendAgentResult,
} from '@/lib/ai-agent/client';

import { useFrontendAgent } from './useFrontendAgent';

jest.mock('@/lib/ai-agent/client', () => ({ runFrontendAgent: jest.fn() }));

it.each(['停止', '切换影片'])(
  '%s后旧请求的回调和完成事件不会影响新请求',
  async (action) => {
    const run = jest.mocked(runFrontendAgent);
    run.mockReset();
    const completions: Array<(r: RunFrontendAgentResult) => void> = [];
    run.mockImplementation(
      () => new Promise((resolve) => completions.push(resolve)),
    );
    const { result, rerender } = renderHook(
      ({ sessionKey }) => useFrontendAgent({ tools: [], sessionKey }),
      { initialProps: { sessionKey: 'one' } },
    );
    act(() => {
      void result.current.sendMessage('第一条');
      void result.current.sendMessage('重复');
    });
    expect(run).toHaveBeenCalledTimes(1);
    if (action === '停止') act(() => result.current.stop());
    else rerender({ sessionKey: 'two' });
    act(() => {
      void result.current.sendMessage('第二条');
    });
    await act(async () => {
      run.mock.calls[1][0].onTextDelta?.('新消息');
      run.mock.calls[0][0].onTextDelta?.('旧消息');
      completions[0]({ content: '旧消息', toolTraces: [], citations: [] });
    });
    expect(result.current.isRunning).toBe(true);
    expect(result.current.streamingContent).toBe('新消息');
    expect(result.current.messages.map((m) => m.content)).not.toContain(
      '旧消息',
    );
    await act(async () =>
      completions[1]({ content: '新消息', toolTraces: [], citations: [] }),
    );
    expect(result.current.isRunning).toBe(false);
    expect(result.current.messages.at(-1)?.content).toBe('新消息');
  },
);
