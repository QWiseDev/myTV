/** @jest-environment node */

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { canAccessAdultModule } from '@/lib/config';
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
jest.mock('@/lib/config', () => ({ canAccessAdultModule: jest.fn() }));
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

  const renderPage = async (
    params: Record<string, string | string[] | undefined>,
  ) => {
    const suspenseElement = SourceBrowserPage({
      searchParams: Promise.resolve(params),
    });
    const inner = suspenseElement.props.children as React.ReactElement<{
      searchParams: Promise<Record<string, string | string[] | undefined>>;
    }>;
    return await (
      inner.type as (props: {
        searchParams: Promise<Record<string, string | string[] | undefined>>;
      }) => Promise<React.ReactElement>
    )(inner.props);
  };

  it('允许访客访问普通分类', async () => {
    const page = await renderPage({ source: 'guest', type_id: '2' });
    expect(page.type).toBe(SourceBrowserPageClient);
  });

  it.each<[boolean, Record<string, string | string[]>, string]>([
    [false, { source: 'guest', type_id: '2' }, 'source=guest&type_id=2'],
    [true, { group: ['adult', 'other'] }, 'group=adult&group=other'],
  ])('访客访问受限时保留原地址回跳 %#', async (enabled, params, query) => {
    jest.mocked(isGuestModeEnabled).mockResolvedValue(enabled);
    await expect(renderPage(params)).rejects.toThrow('redirect');
    expect(redirect).toHaveBeenCalledWith(
      `/login?redirect=${encodeURIComponent(`/source-browser?${query}`)}`,
    );
  });

  it('访客关闭时仍允许有权限的登录用户进入成人片源库', async () => {
    jest.mocked(resolveAuthenticatedUserFromCookieHeader).mockResolvedValue({
      username: 'viewer',
    });
    jest.mocked(isGuestModeEnabled).mockResolvedValue(false);
    jest.mocked(canAccessAdultModule).mockResolvedValueOnce(true);
    const page = await renderPage({ group: 'adult' });
    expect(canAccessAdultModule).toHaveBeenCalledWith('viewer');
    expect(page.type).toBe(SourceBrowserPageClient);
  });

  it('已登录但未授权时跳转到常规片源库', async () => {
    jest.mocked(resolveAuthenticatedUserFromCookieHeader).mockResolvedValue({
      username: 'viewer',
    });
    jest.mocked(canAccessAdultModule).mockResolvedValueOnce(false);
    await expect(renderPage({ group: 'adult' })).rejects.toThrow('redirect');
    expect(redirect).toHaveBeenCalledWith('/source-browser');
  });
});
