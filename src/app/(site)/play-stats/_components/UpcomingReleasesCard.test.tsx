import { act, render, screen } from '@testing-library/react';

import UpcomingReleasesCard from './UpcomingReleasesCard';

const film = {
  id: 'movie-1',
  title: '跨年电影',
  type: 'movie',
  releaseDate: '2027-01-01',
  region: '中国大陆',
};

const response = (items: unknown[]) => Response.json({ items });

afterEach(() => jest.restoreAllMocks());

it('从北京时间今天起查询含首尾的十四天，使用日程日期展示影片', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-31T16:01:00Z'));
  const fetchSpy = jest
    .spyOn(window, 'fetch')
    .mockResolvedValue(response([film]));
  render(<UpcomingReleasesCard revision={0} />);

  expect(await screen.findByText('跨年电影')).toBeInTheDocument();
  expect(screen.getByText('01/01')).toBeInTheDocument();
  expect(fetchSpy).toHaveBeenCalledWith(
    '/api/release-calendar?dateFrom=2027-01-01&dateTo=2027-01-14',
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
});

it('首次断网显示错误，重新加载获得空日程后才显示空状态', async () => {
  jest
    .spyOn(window, 'fetch')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(response([]));
  const view = render(<UpcomingReleasesCard revision={0} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '上映日程加载失败',
  );
  expect(screen.queryByText(/0 部|暂无即将上映/)).not.toBeInTheDocument();

  view.rerender(<UpcomingReleasesCard revision={1} />);
  expect(await screen.findByText('暂无即将上映的内容')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('刷新失败时保留已有片单，取消的请求不会覆盖结果', async () => {
  let resolveOldRequest!: (response: Response) => void;
  const fetchSpy = jest
    .spyOn(window, 'fetch')
    .mockResolvedValueOnce(response([film]))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOldRequest = resolve;
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const view = render(<UpcomingReleasesCard revision={0} />);
  expect(await screen.findByText('跨年电影')).toBeInTheDocument();
  view.rerender(<UpcomingReleasesCard revision={1} />);
  view.rerender(<UpcomingReleasesCard revision={2} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('上次加载');
  expect(fetchSpy.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await act(async () => {
    resolveOldRequest(response([]));
  });
  expect(screen.getByText('跨年电影')).toBeInTheDocument();
  expect(screen.queryByText(/0 部|暂无即将上映/)).not.toBeInTheDocument();
});
