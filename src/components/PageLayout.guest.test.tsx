import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import { clearBrowserAuthCookies } from '@/lib/login-modal';

import PageLayout from './PageLayout';

let mockPathname = '/';
let mockQuery = '';
const mockPush = jest.fn();

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => new URLSearchParams(mockQuery),
}));

jest.mock('./HeaderSearchPanel', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@/lib/watching-updates', () => ({
  getCachedWatchingUpdates: () => null,
  getDetailedWatchingUpdates: () => null,
  subscribeToWatchingUpdatesEvent: () => () => undefined,
}));

function clearTestCookies() {
  document.cookie = 'user_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  document.cookie = 'auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
}

describe('PageLayout guest mode & auth cookie sync', () => {
  beforeEach(() => {
    clearTestCookies();
    mockPathname = '/';
    mockQuery = '';
    localStorage.clear();
  });

  afterEach(() => {
    clearTestCookies();
  });

  it('guest mode keeps the search box (guest sources) but hides SideNav, favorites, and user dropdown', () => {
    document.cookie = `user_auth=${encodeURIComponent(
      JSON.stringify({
        username: 'qiuwei',
        role: 'owner',
        signature: 'legacy-sig',
        timestamp: Date.now(),
      }),
    )}; path=/`;

    const { container } = render(
      <PageLayout initialLoggedIn={false}>
        <div>访客内容</div>
      </PageLayout>,
    );

    expect(container.querySelector('aside')).not.toBeInTheDocument();
    // 访客模式开放搜索（Header 搜索框，限访客源）
    expect(screen.getByRole('search')).toBeInTheDocument();
    expect(screen.queryByTitle('收藏夹')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'User Menu' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '登录' })).toBeInTheDocument();
    // 历史/在追入口对访客可见（点击弹登录引导而非面板）
    expect(screen.getByTitle('历史 / 在追')).toBeInTheDocument();

    const header = container.querySelector('header');
    expect(header?.className).not.toContain('md:left-44');
  });

  it('treats expired timestamp cookie as logged out on non-guest routes like /play', () => {
    mockPathname = '/play';
    const expiredTs = Date.now() - 8 * 24 * 60 * 60 * 1000;
    document.cookie = `user_auth=${encodeURIComponent(
      JSON.stringify({
        username: 'qiuwei',
        role: 'owner',
        signature: 'old-sig',
        timestamp: expiredTs,
      }),
    )}; path=/`;

    const { container } = render(
      <PageLayout initialLoggedIn={false}>
        <div>播放内容</div>
      </PageLayout>,
    );

    expect(container.querySelector('aside')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'User Menu' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '登录' })).toBeInTheDocument();
  });

  it('immediately hides logged-in chrome and user menu when clearBrowserAuthCookies runs', () => {
    document.cookie = `user_auth=${encodeURIComponent(
      JSON.stringify({
        username: 'qiuwei',
        role: 'owner',
        signature: 'valid-sig',
        timestamp: Date.now(),
      }),
    )}; path=/`;

    const { container } = render(
      <PageLayout initialLoggedIn>
        <div>首页内容</div>
      </PageLayout>,
    );

    expect(container.querySelector('aside')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'User Menu' }),
    ).toBeInTheDocument();

    act(() => {
      clearBrowserAuthCookies();
    });

    expect(container.querySelector('aside')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'User Menu' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '登录' })).toBeInTheDocument();
  });

  it.each(['/play', '/live', '/shortvideo'])('fits the %s viewport', (path) => {
    mockPathname = path;
    document.cookie = `user_auth=${encodeURIComponent(
      JSON.stringify({
        username: 'qiuwei',
        role: 'owner',
        signature: 'valid-sig',
        timestamp: Date.now(),
      }),
    )}; path=/`;

    const { container } = render(
      <PageLayout initialLoggedIn>
        <div>播放内容</div>
      </PageLayout>,
    );

    const main = container.querySelector('main');
    expect(main).toBeInTheDocument();
    expect(main?.className).toContain(
      'pb-[calc(3.5rem+env(safe-area-inset-bottom))]',
    );
    expect(main?.className).toContain('md:pb-0');
    expect(main?.className).toContain('md:h-screen');
    expect(main?.firstElementChild).toHaveClass('md:h-full');
    expect(main?.style.paddingBottom).toBe('');
  });
  it('shows the 黄果 channel only when the user group is authorized', () => {
    document.cookie = `user_auth=${encodeURIComponent(JSON.stringify({ username: 'tester', role: 'user', signature: 'sig', timestamp: Date.now() }))}; path=/`;

    const { unmount } = render(
      <PageLayout initialLoggedIn canAccessAdult={false}>
        首页内容
      </PageLayout>,
    );
    expect(
      screen.queryByRole('link', { name: /黄果/ }),
    ).not.toBeInTheDocument();
    unmount();

    render(
      <PageLayout initialLoggedIn canAccessAdult>
        首页内容
      </PageLayout>,
    );
    expect(screen.getByRole('link', { name: /黄果/ })).toHaveAttribute(
      'href',
      '/source-browser?group=adult',
    );
  });

  it('keeps the same navigation nodes while content and active channel change', () => {
    document.cookie = `user_auth=${encodeURIComponent(JSON.stringify({ username: 'tester', role: 'user', signature: 'sig', timestamp: Date.now() }))}; path=/`;
    const { container, rerender } = render(
      <PageLayout initialLoggedIn canAccessAdult>
        首页内容
      </PageLayout>,
    );
    const navigation = () =>
      Array.from(container.querySelectorAll('header, aside, nav'));
    const original = navigation();
    expect(original).toHaveLength(4);
    for (const [path, query, href] of [
      ['/source-browser', 'source=test&type_id=3', '/source-browser'],
      ['/source-browser', 'group=adult', '/source-browser?group=adult'],
      ['/douban', 'type=tv', '/douban?type=tv'],
      ['/shortvideo', '', '/shortvideo'],
      ['/douban', 'type=short-drama', '/douban?type=short-drama'],
      ['/douban', 'type=tv', '/douban?type=tv'],
    ]) {
      mockPathname = path;
      mockQuery = query;
      rerender(
        <PageLayout initialLoggedIn canAccessAdult>
          {href}
        </PageLayout>,
      );
      expect(screen.getByRole('main')).toHaveTextContent(href);
      expect(navigation()).toHaveLength(original.length);
      navigation().forEach((node, i) => expect(node).toBe(original[i]));
      expect(
        container.querySelector('aside a[data-active="true"]'),
      ).toHaveAttribute('href', href);
    }
  });
});
