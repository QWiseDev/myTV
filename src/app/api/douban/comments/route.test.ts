/** @jest-environment node */

import type { NextRequest } from 'next/server';

const mockFetch = jest.fn();
const mockRequireGuestAccessOrResponse = jest.fn();
jest.mock('@/lib/guest-access.server', () => ({
  resolveActiveRequestUser: async () => null,
}));
jest.mock('@/lib/config', () => ({ getCacheTime: async () => 300 }));
jest.mock('@/lib/guest-source', () => ({
  requireGuestAccessOrResponse: (...args: unknown[]) =>
    mockRequireGuestAccessOrResponse(...args),
}));
jest.mock('@/lib/douban-anti-crawler', () => ({
  fetchDoubanWithVerification: mockFetch,
}));
jest.mock('@/lib/douban-challenge', () => ({
  isDoubanChallengePage: () => false,
  bypassDoubanPowChallenge: jest.fn(),
}));
jest.mock('@/lib/douban-comments-parser', () => ({
  parseDoubanCommentsPage: () => ({
    comments: [],
    hasMore: false,
    nextStart: null,
  }),
}));

const primitives = jest.requireActual(
  'next/dist/compiled/@edge-runtime/primitives',
);
let GET: typeof import('./route').GET;

beforeAll(async () => {
  global.Request = primitives.Request;
  global.Response = primitives.Response;
  global.Headers = primitives.Headers;
  ({ GET } = await import('./route'));
});
beforeEach(() => {
  mockFetch.mockReset();
  mockRequireGuestAccessOrResponse.mockReset().mockResolvedValue(null);
});

it.each([
  'id=..%2F1',
  'id=1&limit=NaN',
  'id=1&start=Infinity',
  'id=1&sort=invalid',
])('拒绝非法短评参数 %s', async (query) => {
  const response = await GET(
    new Request(
      `http://localhost/api/douban/comments?${query}`,
    ) as unknown as NextRequest,
  );
  expect(response.status).toBe(400);
  expect(mockFetch).not.toHaveBeenCalled();
});

it('访客访问关闭时直接返回 401 且不请求豆瓣', async () => {
  mockRequireGuestAccessOrResponse.mockResolvedValue(
    new Response(JSON.stringify({ error: '访客访问已关闭，请登录后使用' }), {
      status: 401,
    }),
  );

  const response = await GET(
    new Request(
      'http://localhost/api/douban/comments?id=123456',
    ) as unknown as NextRequest,
  );
  expect(response.status).toBe(401);
  expect(mockFetch).not.toHaveBeenCalled();
});

export {};
