import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { getDoubanCategories } from '@/lib/douban.client';

import DoubanPage from './page';

let mockChannel = 'short-drama';
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams({ type: mockChannel }),
}));
jest.mock('@/lib/access-log', () => ({ logAccess: jest.fn() }));
jest.mock('@/lib/douban.client', () => ({ getDoubanCategories: jest.fn() }));
jest.mock('@/components/VirtualDoubanGrid', () => ({
  __esModule: true,
  default: ({ onLoadMore }: { onLoadMore: () => void }) => (
    <button onClick={onLoadMore}>加载更多</button>
  ),
}));

it('短剧直接加载原分类，翻页沿用短剧分类，切回剧集从综合第一页开始', async () => {
  jest.mocked(getDoubanCategories).mockResolvedValue({
    code: 200,
    message: 'success',
    list: [{ id: '1', title: '测试', poster: '', rate: '', year: '2026' }],
  });
  const { rerender } = render(<DoubanPage />);
  expect(screen.getByRole('heading', { name: '短剧' })).toBeInTheDocument();
  const expectPage = (type: string, pageStart: number) =>
    waitFor(() =>
      expect(getDoubanCategories).toHaveBeenLastCalledWith({
        kind: 'tv',
        category: 'tv',
        type,
        pageLimit: 25,
        pageStart,
      }),
    );
  await expectPage('tv_short_drama', 0);
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  await expectPage('tv_short_drama', 25);
  mockChannel = 'tv';
  rerender(<DoubanPage />);
  expect(screen.getByRole('heading', { name: '电视剧' })).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: '短剧' }),
  ).not.toBeInTheDocument();
  await expectPage('tv', 0);
});
