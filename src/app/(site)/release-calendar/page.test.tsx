import { fireEvent, render, screen, within } from '@testing-library/react';

import type { ReleaseCalendarItem, ReleaseCalendarResult } from '@/lib/types';
import * as aiHooks from '@/hooks/useAiRecommendStatus';
import * as loginHooks from '@/hooks/useIsLoggedIn';

import ReleaseCalendarPage from './page';

jest.mock('@/hooks/useIsLoggedIn', () => ({ useIsLoggedIn: jest.fn() }));
jest.mock('@/hooks/useAiRecommendStatus', () => ({
  useAiRecommendStatus: jest.fn(),
}));

const items: ReleaseCalendarItem[] = Array.from({ length: 21 }, (_, index) => ({
  id: `release-${index}`,
  title: index === 20 ? '月末新片' : `影片 ${index + 1}`,
  director: index === 20 ? '目标导演' : '另一位导演',
  actors: '主演',
  type: index === 20 ? 'tv' : 'movie',
  region: index === 20 ? '香港' : '大陆',
  genre: '剧情',
  releaseDate: index === 20 ? '2026-12-31' : '2026-12-01',
  source: 'manmankan',
  createdAt: 0,
  updatedAt: 0,
}));

const calendar: ReleaseCalendarResult = {
  items,
  total: items.length,
  hasMore: false,
  filters: {
    types: [
      { value: 'movie', label: '电影', count: 20 },
      { value: 'tv', label: '电视剧', count: 1 },
    ],
    regions: [{ value: '香港', label: '香港', count: 1 }],
    genres: [{ value: '剧情', label: '剧情', count: 21 }],
  },
};

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T16:05:00Z'));
});

afterEach(() => jest.restoreAllMocks());

test('网格、月历当日片单与时间线都能看到海报和剧情', async () => {
  const item = {
    ...items[0],
    cover: 'https://p0.pipi.cn/poster.jpg',
    description: '两个人在小城重逢。',
  };
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(Response.json({ ...calendar, items: [item], total: 1 }));
  render(<ReleaseCalendarPage />);
  for (const view of ['网格视图', '日历视图', '时间线视图']) {
    fireEvent.click(screen.getByRole('button', { name: view }));
    expect(await screen.findByText(item.description)).toBeVisible();
    expect(
      screen
        .getAllByAltText('')
        .some((image) => image.getAttribute('src') === item.cover),
    ).toBe(true);
  }
});

test('坏海报回退到上映日期，保留影片的站内搜索入口', async () => {
  const item = { ...items[0], cover: 'https://images.example/poster.jpg' };
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(Response.json({ ...calendar, items: [item], total: 1 }));
  render(<ReleaseCalendarPage />);
  const link = await screen.findByRole('link', {
    name: `站内搜索《${item.title}》`,
  });
  expect(link).toHaveAttribute(
    'href',
    `/search?q=${encodeURIComponent(item.title)}`,
  );
  fireEvent.error(within(link).getByAltText(''));
  expect(within(link).getByLabelText('2026年12月1日')).toBeInTheDocument();
  expect(within(link).queryByAltText('')).not.toBeInTheDocument();
});

test('搜索立即覆盖第二页的导演，重置后直接恢复原片单', async () => {
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(Response.json(calendar));
  render(<ReleaseCalendarPage />);
  await screen.findByRole('heading', { name: '影片 1' });
  fireEvent.change(screen.getByPlaceholderText(/片名|标题/), {
    target: { value: '目标导演' },
  });
  expect(screen.getByRole('heading', { name: '月末新片' })).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: '影片 1' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: '下一页' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重置筛选' }));
  expect(screen.getByRole('heading', { name: '影片 1' })).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('月历和时间线包含第二页排期，并响应相同的日期和地区筛选', async () => {
  jest.spyOn(global, 'fetch').mockResolvedValue(Response.json(calendar));
  render(<ReleaseCalendarPage />);
  await screen.findByRole('heading', { name: '影片 1' });
  fireEvent.click(screen.getByRole('button', { name: '日历视图' }));
  fireEvent.click(
    screen.getByRole('button', { name: '2026年12月31日，1 部上映' }),
  );
  const day = screen.getByRole('region', { name: '当日片单' });
  expect(within(day).getByRole('link', { name: '月末新片' })).toHaveAttribute(
    'href',
    `/search?q=${encodeURIComponent('月末新片')}`,
  );
  expect(
    screen.queryByRole('button', { name: '下一页' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '时间线视图' }));
  fireEvent.change(screen.getByLabelText('开始日期'), {
    target: { value: '2026-12-31' },
  });
  fireEvent.change(screen.getByLabelText('结束日期'), {
    target: { value: '2026-12-31' },
  });
  fireEvent.change(screen.getByLabelText('地区'), {
    target: { value: '香港' },
  });
  expect(screen.getByRole('heading', { name: '月末新片' })).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: '影片 1' }),
  ).not.toBeInTheDocument();
});

test('刷新失败时保留片单并可重试，登录过期时收起受限数据', async () => {
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(Response.json(calendar))
    .mockResolvedValueOnce(
      Response.json({ error: '电影日程暂时无法获取' }, { status: 502 }),
    )
    .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }));
  render(<ReleaseCalendarPage />);
  await screen.findByRole('heading', { name: '影片 1' });
  fireEvent.click(screen.getByRole('button', { name: '刷新日程' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '电影日程暂时无法获取',
  );
  expect(screen.getByRole('heading', { name: '影片 1' })).toBeVisible();
  expect(fetchMock.mock.calls[1][0]).toBe('/api/release-calendar?refresh=true');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByRole('button', { name: '重新登录' })).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: '影片 1' }),
  ).not.toBeInTheDocument();
});

test('日历提问复用当前筛选后的真实日程，切换筛选清除旧回答', async () => {
  const auth = jest.mocked(loginHooks.useIsLoggedIn).mockReturnValue(true);
  const ai = jest.mocked(aiHooks.useAiRecommendStatus).mockReturnValue(true);
  const mock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(Response.json(calendar))
    .mockResolvedValueOnce(
      Response.json({ message: { content: '[{"number":1}]' } }),
    );
  try {
    render(<ReleaseCalendarPage />);
    await screen.findByRole('button', { name: 'AI 问日历' });
    fireEvent.change(screen.getByLabelText('地区'), {
      target: { value: '香港' },
    });
    fireEvent.change(screen.getByLabelText('上映日历问题'), {
      target: { value: '月底有哪些港剧？' },
    });
    expect(mock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'AI 问日历' }));
    expect(await screen.findByText('2026-12-31 · 月末新片')).toBeVisible();
    const payload = String(mock.mock.calls[1][1]?.body);
    expect(payload).toContain('月底有哪些港剧');
    expect(payload).not.toContain('影片 1');
    fireEvent.click(screen.getByRole('button', { name: '重置筛选' }));
    expect(screen.queryByText('2026-12-31 · 月末新片')).toBeNull();
  } finally {
    auth.mockReset();
    ai.mockReset();
  }
});
