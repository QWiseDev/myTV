import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';

import LoginModal from '@/components/LoginModal';

import PlayStatsPage from './page';

jest.mock('next/navigation', () => ({
  usePathname: () => '/play-stats',
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('@/lib/auth', () => ({
  getAuthInfoFromBrowserCookie: jest.fn(),
}));

jest.mock('./_components/AdminStatsPanel', () => ({
  __esModule: true,
  default: ({ statsData }: { statsData: unknown }) =>
    statsData ? <h1>播放统计</h1> : null,
}));

const mockBrowserAuth = jest.mocked(getAuthInfoFromBrowserCookie);

function hydratePlayStats(cookieMarker: string) {
  document.cookie = `play_stats_test=${cookieMarker}; Path=/`;
  render(<LoginModal />);

  const container = document.createElement('div');
  container.innerHTML = renderToString(<PlayStatsPage />);
  document.body.appendChild(container);
  render(<PlayStatsPage />, { container, hydrate: true });
}

afterEach(() => {
  document.cookie = 'play_stats_test=; Max-Age=0; Path=/';
  jest.restoreAllMocks();
});

test('已登录时刷新页面，直接显示统计', async () => {
  mockBrowserAuth.mockReturnValue({ username: 'owner', role: 'owner' });
  jest.spyOn(global, 'fetch').mockResolvedValue(Response.json({}));

  hydratePlayStats('logged-in');

  expect(
    await screen.findByRole('heading', { name: '播放统计' }),
  ).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('浏览器没有有效登录态时弹出登录框', async () => {
  mockBrowserAuth.mockReturnValue(null);
  const fetchMock = jest.spyOn(global, 'fetch');

  hydratePlayStats('signed-out');

  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('统计接口返回 401 时弹出登录框', async () => {
  mockBrowserAuth.mockReturnValue({ username: 'owner', role: 'owner' });
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(new Response(null, { status: 401 }));

  hydratePlayStats('rejected');

  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/admin/play-stats',
    expect.objectContaining({ cache: 'no-store' }),
  );
});
