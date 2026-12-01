/** @jest-environment node */

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { resolveAuthenticatedUserFromCookieHeader } from '@/lib/guest-access.server';
import { isGuestModeEnabled } from '@/lib/guest-source';

import SourceBrowserPage from './page';
import SourceBrowserPageClient from './SourceBrowserPageClient';

jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('next/navigation', () => ({
  redirect: jest.fn(() => {
    throw new Error('redirect');
  }),
}));
jest.mock('@/lib/guest-source', () => ({ isGuestModeEnabled: jest.fn() }));
jest.mock('@/lib/user-access', () => ({}));
jest.mock('@/lib/guest-access.server', () => ({
  ...jest.requireActual('@/lib/guest-access.server'),
  resolveAuthenticatedUserFromCookieHeader: jest.fn(),
}));
jest.mock('./SourceBrowserPageClient', () => ({
  __esModule: true,
  default: () => null,
}));

describe('片源库页面访问', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(headers).mockResolvedValue(new Headers());
    jest
      .mocked(resolveAuthenticatedUserFromCookieHeader)
      .mockResolvedValue(null);
    jest.mocked(isGuestModeEnabled).mockResolvedValue(true);
  });

  it('允许访客访问普通分类', async () => {
    const page = await SourceBrowserPage({
      searchParams: Promise.resolve({ source: 'guest', type_id: '2' }),
    });
    expect(page.type).toBe(SourceBrowserPageClient);
  });

  it.each<[boolean, Record<string, string | string[]>, string]>([
    [false, { source: 'guest', type_id: '2' }, 'source=guest&type_id=2'],
    [true, { group: ['adult', 'other'] }, 'group=adult&group=other'],
  ])('访客访问受限时保留原地址回跳 %#', async (enabled, params, query) => {
    jest.mocked(isGuestModeEnabled).mockResolvedValue(enabled);
    await expect(
      SourceBrowserPage({ searchParams: Promise.resolve(params) }),
    ).rejects.toThrow('redirect');
    expect(redirect).toHaveBeenCalledWith(
      `/login?redirect=${encodeURIComponent(`/source-browser?${query}`)}`,
    );
  });

  it('访客关闭时仍允许有效登录用户进入成人片源库', async () => {
    jest.mocked(resolveAuthenticatedUserFromCookieHeader).mockResolvedValue({
      username: 'viewer',
    });
    jest.mocked(isGuestModeEnabled).mockResolvedValue(false);
    const page = await SourceBrowserPage({
      searchParams: Promise.resolve({ group: 'adult' }),
    });
    expect(page.type).toBe(SourceBrowserPageClient);
  });
});
