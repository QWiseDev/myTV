import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { renderToString } from 'react-dom/server';

import * as aiStatus from '@/hooks/useAiRecommendStatus';

import { clearVideoSearchCacheForTests } from './hooks/useVideoSearch';
import SearchPage from './SearchPageClient';

jest.mock('@/hooks/useAiRecommendStatus', () => ({
  useAiRecommendStatus: jest.fn(),
}));

let mockQuery = '第一部';
let mockParams = new URLSearchParams({ q: mockQuery });
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockParams,
}));
jest.mock('@/lib/auth', () => ({
  getAuthInfoFromBrowserCookie: () => ({ username: 'viewer' }),
}));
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

beforeEach(() => {
  clearVideoSearchCacheForTests();
  mockPush.mockReset();
  mockQuery = '第一部';
  mockParams = new URLSearchParams({ q: mockQuery });
});

test('已登录的搜索页首屏显示登录后可用的页签', () => {
  const container = document.createElement('div');
  container.innerHTML = renderToString(<SearchPage initialLoggedIn />);
  expect(
    within(container).queryByRole('button', { name: 'YouTube' }),
  ).not.toBeNull();

  container.innerHTML = renderToString(<SearchPage initialLoggedIn={false} />);
  expect(
    within(container).queryByRole('button', { name: 'YouTube' }),
  ).toBeNull();
});

test('切换 YouTube 并提交新词只查当前页签，返回综合后再查影视', async () => {
  localStorage.setItem('fluidSearch', 'false');
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockImplementation(async () =>
      Response.json({ success: true, videos: [], results: [] }),
    );
  try {
    const page = render(<SearchPage initialLoggedIn />);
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
    page.rerender(<SearchPage initialLoggedIn />);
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

test('只在已提交的原始搜索确实为空时允许按剧情认片，失败可重试', async () => {
  localStorage.setItem('fluidSearch', 'false');
  const status = jest
    .mocked(aiStatus.useAiRecommendStatus)
    .mockReturnValue(true);
  let finish!: (response: Response) => void;
  const mock = jest
    .spyOn(global, 'fetch')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(
      Response.json({ error: '模型繁忙' }, { status: 503 }),
    )
    .mockResolvedValueOnce(Response.json({ message: { content: '[]' } }))
    .mockResolvedValueOnce(
      Response.json({
        results: [
          { title: '另一个结果', year: '2021', episodes: [], source: 's' },
        ],
      }),
    );
  try {
    const page = render(<SearchPage initialLoggedIn />);
    expect(screen.queryByRole('button', { name: 'AI 按剧情找片' })).toBeNull();
    finish(Response.json({ results: [] }));
    const button = await screen.findByRole('button', { name: 'AI 按剧情找片' });
    expect(mock).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('模型繁忙');
    fireEvent.click(button);
    expect(await screen.findByText(/暂时没有认出作品/)).toBeVisible();
    mockParams = new URLSearchParams({ q: '新搜索' });
    page.rerender(<SearchPage initialLoggedIn />);
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(4));
    expect(screen.queryByRole('button', { name: 'AI 按剧情找片' })).toBeNull();
  } finally {
    mock.mockRestore();
    status.mockReset();
    localStorage.clear();
  }
});

test('在 /search 页内提交新词使用 history.pushState 零 RSC 更新，且命中搜索结果缓存不重发请求', async () => {
  localStorage.setItem('fluidSearch', 'false');
  const originalHref = window.location.href;
  window.history.replaceState({}, '', '/search?q=%E7%AC%AC%E4%B8%80%E9%83%A8');
  const pushStateSpy = jest.spyOn(window.history, 'pushState');
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(Response.json({ results: [] }));

  try {
    render(<SearchPage initialLoggedIn />);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/search?q=%E7%AC%AC%E4%B8%80%E9%83%A8',
        expect.anything(),
      ),
    );

    const input = screen.getByPlaceholderText('搜索你想看的影视内容');
    fireEvent.change(input, { target: { value: '第二部' } });
    fireEvent.submit(input.closest('form')!);

    expect(mockPush).not.toHaveBeenCalled();
    expect(pushStateSpy).toHaveBeenCalledWith(
      expect.anything(),
      '',
      '/search?q=%E7%AC%AC%E4%BA%8C%E9%83%A8',
    );
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/search?q=%E7%AC%AC%E4%BA%8C%E9%83%A8',
        expect.anything(),
      ),
    );

    // 切回已搜索过的「第一部」命中客户端 LRU 缓存，不发第 3 次网络请求
    fetchMock.mockClear();
    fireEvent.change(input, { target: { value: '第一部' } });
    fireEvent.submit(input.closest('form')!);
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {
    pushStateSpy.mockRestore();
    fetchMock.mockRestore();
    window.history.replaceState({}, '', originalHref);
    localStorage.clear();
  }
});
