import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import SearchPage from './SearchPageClient';

let mockQuery = '第一部';
let mockParams = new URLSearchParams({ q: mockQuery });
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockParams,
}));
jest.mock('@/hooks/useIsLoggedIn', () => ({ useIsLoggedIn: () => true }));
jest.mock('@/hooks/usePrefetchPlayRoute', () => ({
  usePrefetchPlayRoute: () => {},
}));
jest.mock('@/hooks/useSearchPageAnalytics', () => ({
  useSearchPageAnalytics: () => ({
    handleFilterChange: jest.fn(),
    handleSearch: jest.fn(),
  }),
}));
jest.mock('@/lib/db.client', () => ({
  addSearchHistory: jest.fn(),
  getSearchHistory: async () => [],
  subscribeToDataUpdates: () => () => {},
}));
jest.mock('./_components/VideoResultsSection', () => ({
  VideoResultsSection: () => null,
}));

test('切换 YouTube 并提交新词只查当前页签，返回综合后再查影视', async () => {
  localStorage.setItem('fluidSearch', 'false');
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockImplementation(async () =>
      Response.json({ success: true, videos: [], results: [] }),
    );
  try {
    const page = render(<SearchPage />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'YouTube' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).startsWith('/api/youtube/search'),
        ),
      ).toBe(true),
    );
    fetchMock.mockClear();
    const input = screen.getByPlaceholderText('搜索你想看的影视内容');
    fireEvent.change(input, { target: { value: '第二部' } });
    fireEvent.submit(input.closest('form')!);
    expect(mockPush).toHaveBeenCalledWith(
      `/search?q=${encodeURIComponent('第二部')}`,
    );
    mockQuery = '第二部';
    mockParams = new URLSearchParams({ q: mockQuery });
    page.rerender(<SearchPage />);
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
        `/api/youtube/search?q=${encodeURIComponent(mockQuery)}`,
      ]),
    );
    fetchMock.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '综合' }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
        `/api/search?q=${encodeURIComponent(mockQuery)}`,
      ]),
    );
  } finally {
    fetchMock.mockRestore();
    localStorage.clear();
  }
});
