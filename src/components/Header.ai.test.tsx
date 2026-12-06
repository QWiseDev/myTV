import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import { SiteProvider } from '@/components/SiteProvider';

import Header from './Header';

let mockPathname = '/';

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock('./HeaderSearchPanel', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('./HeaderHistoryPanel', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('./UserMenu', () => ({
  UserMenu: () => null,
}));

jest.mock('./HeaderAiAssistantModal', () => ({
  __esModule: true,
  default: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div role='dialog' aria-label='爆米花 · 追剧搭子'>
        <button type='button' onClick={onClose}>
          关闭测试弹窗
        </button>
      </div>
    ) : null,
}));

function setLoggedInCookie() {
  document.cookie = `user_auth=${encodeURIComponent(
    JSON.stringify({
      username: 'tester',
      role: 'user',
      signature: 'sig',
      timestamp: Date.now(),
    }),
  )}; path=/`;
}

function clearAuthCookie() {
  document.cookie = 'user_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
}

describe('Header AI assistant entry', () => {
  beforeEach(() => {
    mockPathname = '/';
    clearAuthCookie();
    localStorage.clear();
  });

  afterEach(() => {
    clearAuthCookie();
    localStorage.clear();
  });

  it('shows AI assistant button next to search for logged-in users and opens modal on click', async () => {
    setLoggedInCookie();
    localStorage.setItem(
      'home_ai_status_cache_v2',
      JSON.stringify({
        enabled: true,
        timestamp: Date.now(),
        authKey: 'tester',
      }),
    );

    render(
      <SiteProvider siteName='测试站'>
        <Header activePath='/' menuItems={[]} />
      </SiteProvider>,
    );

    const buttons = screen.getAllByRole('button', {
      name: '爆米花 · 追剧搭子',
    });
    expect(buttons.length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(buttons[0]);
    expect(
      await screen.findByRole('dialog', { name: '爆米花 · 追剧搭子' }),
    ).toBeInTheDocument();
  });

  it('hides header AI assistant button on /play so play page keeps its own assistant', () => {
    mockPathname = '/play';
    setLoggedInCookie();
    localStorage.setItem(
      'home_ai_status_cache_v2',
      JSON.stringify({
        enabled: true,
        timestamp: Date.now(),
        authKey: 'tester',
      }),
    );

    render(
      <SiteProvider siteName='测试站'>
        <Header activePath='/play' theater menuItems={[]} />
      </SiteProvider>,
    );

    expect(
      screen.queryByRole('button', { name: '爆米花 · 追剧搭子' }),
    ).not.toBeInTheDocument();
  });

  it('hides header AI assistant button in guest mode', () => {
    localStorage.setItem(
      'home_ai_status_cache_v2',
      JSON.stringify({
        enabled: true,
        timestamp: Date.now(),
        authKey: 'anonymous',
      }),
    );

    render(
      <SiteProvider siteName='测试站'>
        <Header activePath='/' guest menuItems={[]} />
      </SiteProvider>,
    );

    expect(
      screen.queryByRole('button', { name: '爆米花 · 追剧搭子' }),
    ).not.toBeInTheDocument();
  });

  it('does not request /api/douban hot keywords in guest mode', () => {
    const originalFetch = global.fetch;
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    try {
      render(
        <SiteProvider siteName='测试站'>
          <Header activePath='/' guest menuItems={[]} />
        </SiteProvider>,
      );

      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
    }
  });
});
