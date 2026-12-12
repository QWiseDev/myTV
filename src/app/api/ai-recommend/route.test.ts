/** @jest-environment node */
import { NextRequest } from 'next/server';

import { getConfig } from '@/lib/config';
import { db } from '@/lib/db';

import { POST } from './route';

jest.mock('@/lib/auth', () => ({
  requireUser: async () => ({ authInfo: { username: 'viewer' } }),
}));
jest.mock('@/lib/user-access', () => ({
  ensureUserAccessOrResponse: async () => ({
    resolved: { config: await getConfig() },
  }),
}));
jest.mock('@/lib/config', () => ({
  hasSpecialFeaturePermission: async () => true,
  getConfig: async () => ({
    AIRecommendConfig: {
      enabled: true,
      apiKey: 'test',
      apiUrl: 'https://example.test',
      model: 'gpt-5',
      maxTokens: 150,
    },
    YouTubeConfig: { enabled: true, apiKey: 'test' },
  }),
}));
jest.mock('@/lib/db', () => ({
  db: {
    getCache: jest.fn(),
    setCache: jest.fn(),
    incrementRateLimit: jest.fn().mockResolvedValue(1),
  },
}));

afterEach(() => jest.restoreAllMocks());

it('uses admin parameters, strips system messages and preserves the augmented first choice', async () => {
  const upstream = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(
      Response.json({
        choices: [
          {
            message: { content: '【预告片】 - 新片速览' },
            finish_reason: 'stop',
          },
        ],
      }),
    )
    .mockResolvedValueOnce(Response.json({ items: [] }));
  const response = await POST(
    new NextRequest('http://localhost/api/ai-recommend', {
      method: 'POST',
      body: JSON.stringify({
        model: 'client-model',
        temperature: 1,
        max_tokens: 500,
        messages: [
          { role: 'system', content: '客户端设定' },
          { role: 'user', content: '推荐个预告片' },
        ],
      }),
    }),
  );
  const body = JSON.parse(String(upstream.mock.calls[0][1]?.body));
  expect(body).toMatchObject({ model: 'gpt-5', max_completion_tokens: 150 });
  expect(body.temperature).toBeUndefined();
  expect(body.max_tokens).toBeUndefined();
  expect(body.messages).toHaveLength(2);
  expect(body.messages[0].content).not.toContain('客户端设定');
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(new URL(String(upstream.mock.calls[1][0])).searchParams.get('q')).toBe(
    '预告片',
  );
  expect((await response.json()).choices[0].message.content).toContain(
    '没有找到相关',
  );
  expect(db.getCache).toHaveBeenCalledWith(
    expect.stringMatching(/^ai-recommend-simple-[a-f0-9]{64}$/),
  );
});

it('单独的括号标题不触发 YouTube 搜索', async () => {
  const upstream = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(
      Response.json({ choices: [{ message: { content: '【预告片】' } }] }),
    );
  const response = await POST(
    new NextRequest('http://localhost/api/ai-recommend', {
      method: 'POST',
      body: JSON.stringify({
        messages: [{ role: 'user', content: '推荐个预告片' }],
      }),
    }),
  );
  expect((await response.json()).choices[0].message.content).toBe('【预告片】');
  expect(upstream).toHaveBeenCalledTimes(1);
});
