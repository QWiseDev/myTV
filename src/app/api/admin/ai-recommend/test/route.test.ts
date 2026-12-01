/** @jest-environment node */
import { NextRequest } from 'next/server';

import { POST } from './route';

jest.mock('@/lib/admin-auth', () => ({
  requireAdmin: async () => ({ role: 'admin' }),
}));
afterEach(() => jest.restoreAllMocks());
it.each([
  ['gpt-5', 'max_completion_tokens'],
  ['o3-mini', 'max_completion_tokens'],
  ['deepseek-reasoner', 'max_tokens'],
])(
  'tests %s on an administrator-selected local endpoint',
  async (model, param) => {
    const upstream = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        Response.json({ choices: [{ message: { content: '测试成功' } }] }),
      );
    const result = await POST(
      new NextRequest('http://localhost/api/admin/ai-recommend/test', {
        method: 'POST',
        body: JSON.stringify({
          apiUrl: 'http://localhost:11434/v1',
          apiKey: 'test',
          model,
        }),
      }),
    );
    expect((await result.json()).success).toBe(true);
    expect(upstream.mock.calls[0][0]).toBe(
      'http://localhost:11434/v1/chat/completions',
    );
    const body = JSON.parse(String(upstream.mock.calls[0][1]?.body));
    expect(body[param]).toBe(1500);
    expect(body.temperature).toBeUndefined();
  },
);
