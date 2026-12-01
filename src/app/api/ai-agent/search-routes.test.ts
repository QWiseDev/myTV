/** @jest-environment node */
import { NextRequest } from 'next/server';

import { requireUser } from '@/lib/auth';
import { getConfig } from '@/lib/config';

import { POST as media } from './media-search/route';
import { POST as web } from './web-search/route';

jest.mock('@/lib/auth', () => ({ requireUser: jest.fn() }));
jest.mock('@/lib/config', () => ({ getConfig: jest.fn() }));
jest.mock('@/lib/user-access', () => ({
  ensureUserAccessOrResponse: async () => ({}),
}));
jest.mock('@/lib/ai-agent/media-search.server', () => ({
  performMediaSearch: async ({ query }: { query: string }) => ({ query }),
}));
jest.mock('@/lib/ai-agent/web-search.server', () => ({
  performWebSearch: async (query: string) => ({ query }),
}));
it.each([media, web])(
  'gates tool routes and validates requests before dispatch',
  async (route) => {
    const request = (query: string) =>
      new NextRequest('http://localhost/', {
        method: 'POST',
        body: JSON.stringify({ query }),
      });
    (requireUser as jest.Mock)
      .mockResolvedValueOnce({ response: new Response(null, { status: 401 }) })
      .mockResolvedValue({ authInfo: { username: 'viewer' } });
    (getConfig as jest.Mock)
      .mockResolvedValueOnce({})
      .mockResolvedValue({ AIRecommendConfig: { enabled: true } });
    expect((await route(request('影'))).status).toBe(401);
    expect((await route(request('影'))).status).toBe(403);
    expect((await route(request(' '))).status).toBe(400);
    expect(await (await route(request(' 影 '))).json()).toEqual({
      query: '影',
    });
  },
);
