/** @jest-environment node */
import { NextRequest } from 'next/server';

import { requireUser } from '@/lib/auth';
import { getConfig, hasSpecialFeaturePermission } from '@/lib/config';

import { POST as chat } from './chat/route';
import { POST as media } from './media-search/route';
import { POST as web } from './web-search/route';
import { GET as history, POST as recommend } from '../ai-recommend/route';
import { GET as status } from '../ai-recommend/status/route';

jest.mock('@/lib/db', () => ({ db: { getCache: jest.fn() } }));
jest.mock('@/lib/auth', () => ({ requireUser: jest.fn() }));
jest.mock('@/lib/config', () => ({
  getConfig: jest.fn(),
  hasSpecialFeaturePermission: jest.fn().mockResolvedValue(true),
}));
jest.mock('@/lib/user-access', () => ({
  ensureUserAccessOrResponse: async () => ({
    resolved: { config: await getConfig() },
  }),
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

it.each([chat, media, web, recommend, history, status])(
  'denies AI access to a logged-in viewer without the feature',
  async (route) => {
    (requireUser as jest.Mock).mockResolvedValue({
      authInfo: { username: 'viewer' },
    });
    (getConfig as jest.Mock).mockResolvedValue({
      AIRecommendConfig: {
        enabled: true,
        apiKey: 'test',
        apiUrl: 'https://example.test',
      },
    });
    (hasSpecialFeaturePermission as jest.Mock).mockResolvedValueOnce(false);
    const upstream = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('unexpected upstream call'));
    try {
      const response = await route(
        new NextRequest('http://localhost/', {
          method: 'POST',
          body: JSON.stringify({
            query: '电影',
            messages: [{ role: 'user', content: '电影' }],
          }),
        }),
      );
      expect(response.status).toBe(403);
      if (route === status)
        expect(await response.json()).toEqual({ enabled: false });
      expect(upstream).not.toHaveBeenCalled();
    } finally {
      upstream.mockRestore();
    }
  },
);
