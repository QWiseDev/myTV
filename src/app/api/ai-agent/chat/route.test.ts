/** @jest-environment node */
import { NextRequest } from 'next/server';

import { requireUser } from '@/lib/auth';
import { getConfig } from '@/lib/config';

import { POST } from './route';

jest.mock('@/lib/db', () => ({
  db: { incrementRateLimit: jest.fn().mockResolvedValue(1) },
}));
jest.mock('@/lib/auth', () => ({ requireUser: jest.fn() }));
jest.mock('@/lib/config', () => ({
  getConfig: jest.fn(),
  hasSpecialFeaturePermission: async () => true,
}));
jest.mock('@/lib/user-access', () => ({
  ensureUserAccessOrResponse: async () => ({
    resolved: { config: await getConfig() },
  }),
}));

const question = { role: 'user', content: '推荐电影' };
const config = {
  SiteConfig: { SiteName: '测试影院' },
  AIRecommendConfig: {
    enabled: true,
    model: 'o3-mini',
    maxTokens: 200,
    apiUrl: 'https://example.test/v1',
    apiKey: 'test',
  },
};
function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/ai-agent/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  (requireUser as jest.Mock).mockResolvedValue({
    authInfo: { username: 'tester' },
  });
  (getConfig as jest.Mock).mockResolvedValue(config);
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(
      Response.json({ choices: [{ message: { content: '好' } }] }),
    );
});
afterEach(() => {
  jest.restoreAllMocks();
});

it('checks authentication and the admin switch before contacting the provider', async () => {
  (requireUser as jest.Mock).mockResolvedValueOnce({
    response: new Response(null, { status: 401 }),
  });
  expect((await post({ messages: [question] })).status).toBe(401);
  (getConfig as jest.Mock).mockResolvedValueOnce({
    AIRecommendConfig: { enabled: false },
  });
  expect((await post({ messages: [question] })).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps server-owned instructions, tool schemas and model limits across a truncated conversation', async () => {
  const reply = await post({
    messages: [
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'x',
            type: 'function',
            function: { name: 'web_search', arguments: '{}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'x', content: 'result' },
      ...Array(39).fill(question),
    ],
    contextHint: { siteName: 'client-site', page: '首页\n' + 'x'.repeat(100) },
    tools: ['web_search', 'unregistered'].map((name) => ({
      type: 'function',
      function: { name, description: 'client-schema', parameters: {} },
    })),
  });
  expect((await reply.json()).message.content).toBe('好');
  const body = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body));
  expect(body.messages[0].content).toContain('测试影院');
  expect(body.messages.some((m: { role: string }) => m.role === 'tool')).toBe(
    false,
  );
  expect(
    body.tools.map((t: { function: { name: string } }) => t.function.name),
  ).toEqual(['web_search']);
  expect(JSON.stringify(body)).not.toContain('client-schema');
  expect(body.max_completion_tokens).toBe(200);
  expect(body.temperature).toBeUndefined();
});

it('rejects an oversized request before contacting the provider', async () => {
  expect(
    (await post({ messages: [{ role: 'user', content: 'x'.repeat(600000) }] }))
      .status,
  ).toBe(413);
  expect(fetch).not.toHaveBeenCalled();
});

it('aggregates fragmented SSE tool arguments and parses the final unterminated line', async () => {
  const chunks = [
    {
      tool_calls: [
        {
          index: 0,
          id: 'one',
          function: { name: 'web_search', arguments: '{"query":' },
        },
      ],
    },
    { tool_calls: [{ index: 0, function: { arguments: '"电影"}' } }] },
  ];
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(
      new Response(
        chunks
          .map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}`)
          .join('\n'),
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
  const events = (await (await post({ messages: [question] })).text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(events.at(-1).payload.message.tool_calls[0].function.arguments).toBe(
    '{"query":"电影"}',
  );
});

it('extracts DSML from a non-streaming upstream response', async () => {
  const content =
    '<|DSML|function_calls><|DSML|invoke name="web_search"><|DSML|parameter name="query" string="true">电影</|DSML|parameter></|DSML|invoke></|DSML|function_calls>';
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(
      Response.json({ choices: [{ message: { content } }] }),
    );
  const result = await (
    await post({
      messages: [question],
      tools: [{ type: 'function', function: { name: 'web_search' } }],
    })
  ).json();
  expect(result.message.tool_calls[0].function.name).toBe('web_search');
});

it('aborts a JSON response whose headers arrive but whose body stalls', async () => {
  jest.useFakeTimers();
  try {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let bodyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      bodyStarted = resolve;
    });
    jest.mocked(fetch).mockImplementationOnce(
      async (_url, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener('abort', () =>
                controller.error(new DOMException('timeout', 'AbortError')),
              );
              bodyStarted();
            },
          }),
          { headers: { 'Content-Type': 'application/json' } },
        ),
    );
    const response = post({ messages: [question] });
    await started;
    await jest.advanceTimersByTimeAsync(45001);
    expect((await (await response).json()).error).toMatch(/超时/);
  } finally {
    jest.useRealTimers();
  }
});

it('keeps playback spoiler instructions in a tool-free summary', async () => {
  await post({
    messages: [question],
    tools: [],
    contextHint: { page: '播放页 (/play)', videoTitle: '三体' },
  });
  const body = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body));
  expect(body.messages[0].content).toContain('严守防剧透底线');
  expect(body.tools).toBeUndefined();
});

it('ends a partial answer with an error when the upstream emits an SSE error', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(
      new Response(
        [
          'data: {"choices":[{"delta":{"content":"这部剧的主角是"}}]}',
          'data: {"error":{"message":"upstream error"}}',
          'data: [DONE]',
        ].join('\n\n'),
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
  const events = (await (await post({ messages: [question] })).text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(events.map((event) => event.type)).toEqual(['delta', 'error']);
  expect(events.at(-1).error).toContain('重试');
});

it('finishes a turn on a fragmented [DONE] before the upstream closes', async () => {
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = jest.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      upstream = controller;
    },
    cancel,
  });
  jest.mocked(fetch).mockResolvedValueOnce(
    new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream' },
    }),
  );
  const response = await post({ messages: [question] });
  const encoder = new TextEncoder();
  upstream.enqueue(
    encoder.encode(
      'data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DO',
    ),
  );
  upstream.enqueue(encoder.encode('NE]\r\n\r\n'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  const cancelledBeforeEof = cancel.mock.calls.length;
  if (!cancelledBeforeEof) upstream.close();
  const events = (await response.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(events.map((event) => event.type)).toEqual(['delta', 'done']);
  expect(events[1].payload.message.content).toBe('好');
  expect(cancelledBeforeEof).toBe(1);
});
