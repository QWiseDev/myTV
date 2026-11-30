import {
  createFrontendTool,
  formatPlaybackTime,
  runFrontendAgent,
} from './client';

describe('ai-agent client SDK', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('formats playback seconds into mm:ss or hh:mm:ss', () => {
    expect(formatPlaybackTime(0)).toBe('00:00');
    expect(formatPlaybackTime(75)).toBe('01:15');
    expect(formatPlaybackTime(3661)).toBe('01:01:01');
    expect(formatPlaybackTime(-10)).toBe('00:00');
    expect(formatPlaybackTime(Number.NaN)).toBe('00:00');
  });

  it('executes frontend tools across turns and collects web search citations', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          model: 'gpt-test',
          finishReason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'get_playback_info',
                  arguments: '{}',
                },
              },
              {
                id: 'call_2',
                type: 'function',
                function: {
                  name: 'web_search',
                  arguments: JSON.stringify({ query: '繁花 豆瓣评分' }),
                },
              },
            ],
          },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          model: 'gpt-test',
          finishReason: 'stop',
          message: {
            role: 'assistant',
            content: '你正在看《繁花》第 3 集，进度 12:30，豆瓣口碑很高。',
          },
        }),
      } as Response);

    global.fetch = fetchMock;

    const traceSnapshots: number[] = [];
    const result = await runFrontendAgent({
      messages: [{ role: 'user', content: '我现在看到哪了，这部剧口碑如何？' }],
      tools: [
        createFrontendTool({
          name: 'get_playback_info',
          label: '读取当前播放信息',
          description: '读取播放状态',
          parameters: { type: 'object', properties: {} },
          execute: async () => ({
            title: '繁花',
            currentEpisodeNumber: 3,
            currentTimeFormatted: '12:30',
          }),
        }),
        createFrontendTool<{ query?: string }>({
          name: 'web_search',
          label: '联网搜索',
          description: '联网搜索',
          parameters: {
            type: 'object',
            properties: { query: { type: 'string' } },
          },
          summarizeArgs: (args) => `「${args.query || ''}」`,
          execute: async (args) => ({
            query: args.query,
            engine: 'bing',
            results: [
              {
                title: '繁花 - 豆瓣电影',
                url: 'https://movie.douban.com/subject/34874432/',
                snippet: '王家卫执导，豆瓣高分剧集。',
                source: 'bing',
              },
            ],
          }),
        }),
      ],
      onToolTracesUpdate: (traces) => {
        traceSnapshots.push(traces.length);
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondCallBody = JSON.parse(
      (fetchMock.mock.calls[1][1] as RequestInit).body as string,
    );
    expect(
      secondCallBody.messages.filter(
        (m: { role: string }) => m.role === 'tool',
      ),
    ).toHaveLength(2);
    expect(result.content).toContain('《繁花》');
    expect(result.toolTraces).toHaveLength(2);
    expect(result.toolTraces.every((t) => t.status === 'success')).toBe(true);
    expect(result.citations).toEqual([
      expect.objectContaining({
        title: '繁花 - 豆瓣电影',
        url: 'https://movie.douban.com/subject/34874432/',
      }),
    ]);
    expect(traceSnapshots.length).toBeGreaterThan(0);
  });

  it('handles unknown or failing tools gracefully and allows model recovery', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          model: 'gpt-test',
          finishReason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_fail',
                type: 'function',
                function: { name: 'broken_tool', arguments: '{}' },
              },
              {
                id: 'call_missing',
                type: 'function',
                function: { name: 'not_registered', arguments: '{}' },
              },
            ],
          },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          model: 'gpt-test',
          finishReason: 'stop',
          message: {
            role: 'assistant',
            content: '工具调用出现异常，已为你提供备选说明。',
          },
        }),
      } as Response);

    global.fetch = fetchMock;

    const result = await runFrontendAgent({
      messages: [{ role: 'user', content: '测试异常' }],
      tools: [
        createFrontendTool({
          name: 'broken_tool',
          label: '故障工具',
          description: '故意抛错',
          parameters: { type: 'object', properties: {} },
          execute: async () => {
            throw new Error('接口超时');
          },
        }),
      ],
    });

    expect(result.toolTraces[0]).toMatchObject({
      name: 'broken_tool',
      status: 'error',
      error: '接口超时',
    });
    expect(result.toolTraces[1]).toMatchObject({
      name: 'not_registered',
      status: 'error',
    });
    expect(result.content).toContain('备选说明');
  });

  it('forces a final synthesis turn when maxSteps is reached', async () => {
    const toolTurn = {
      ok: true,
      json: async () => ({
        model: 'gpt-test',
        finishReason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_loop',
              type: 'function',
              function: { name: 'ping', arguments: '{}' },
            },
          ],
        },
      }),
    } as Response;

    const finalTurn = {
      ok: true,
      json: async () => ({
        model: 'gpt-test',
        finishReason: 'stop',
        message: {
          role: 'assistant',
          content: '汇总完成。',
        },
      }),
    } as Response;

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(toolTurn)
      .mockResolvedValueOnce(finalTurn);
    global.fetch = fetchMock;

    const result = await runFrontendAgent({
      messages: [{ role: 'user', content: '循环测试' }],
      maxSteps: 1,
      tools: [
        createFrontendTool({
          name: 'ping',
          label: 'Ping',
          description: 'ping',
          parameters: { type: 'object', properties: {} },
          execute: async () => ({ ok: true }),
        }),
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondPayload = JSON.parse(
      (fetchMock.mock.calls[1][1] as RequestInit).body as string,
    );
    expect(secondPayload.tools).toEqual([]);
    expect(result.content).toBe('汇总完成。');
  });
});
