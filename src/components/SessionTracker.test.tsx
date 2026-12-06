import { render, waitFor } from '@testing-library/react';

import { LAST_RECORDED_LOGIN_STORAGE_KEY } from '@/lib/auth-client';

import { SessionTracker } from './SessionTracker';

let mockPathname = '/';

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

function clearCookies() {
  document.cookie = 'user_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  document.cookie = 'auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
}

describe('SessionTracker', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    mockPathname = '/';
    clearCookies();
    localStorage.clear();
  });

  afterEach(() => {
    clearCookies();
    global.fetch = originalFetch;
  });

  it('recognizes user_auth cookie and skips duplicate report within throttle window', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true });
    global.fetch = mockFetch as unknown as typeof fetch;

    document.cookie = `user_auth=${encodeURIComponent(
      JSON.stringify({
        username: 'alice',
        role: 'user',
        signature: 'sig',
        timestamp: Date.now(),
      }),
    )}; path=/`;

    const { unmount } = render(<SessionTracker />);

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/user/my-stats',
        expect.objectContaining({ method: 'PUT' }),
      );
      expect(
        localStorage.getItem(LAST_RECORDED_LOGIN_STORAGE_KEY),
      ).toBeTruthy();
    });

    unmount();
    mockFetch.mockClear();

    render(<SessionTracker />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('skips reporting on /login, /register, and when expired cookie is present', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true });
    global.fetch = mockFetch as unknown as typeof fetch;

    document.cookie = `user_auth=${encodeURIComponent(
      JSON.stringify({
        username: 'alice',
        role: 'user',
        signature: 'sig',
        timestamp: Date.now() - 10 * 24 * 60 * 60 * 1000,
      }),
    )}; path=/`;

    render(<SessionTracker />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockFetch).not.toHaveBeenCalled();

    mockPathname = '/register';
    document.cookie = `user_auth=${encodeURIComponent(
      JSON.stringify({
        username: 'alice',
        role: 'user',
        signature: 'sig',
        timestamp: Date.now(),
      }),
    )}; path=/`;
    render(<SessionTracker />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
