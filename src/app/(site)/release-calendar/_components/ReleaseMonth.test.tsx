import { fireEvent, render, screen } from '@testing-library/react';

import type { ReleaseCalendarItem } from '@/lib/types';

import ReleaseMonth from './ReleaseMonth';

function movie(title: string, releaseDate: string): ReleaseCalendarItem {
  return {
    id: title,
    title,
    releaseDate,
    type: 'movie',
    director: '',
    actors: '',
    region: '',
    genre: '',
    source: 'manmankan',
    createdAt: 0,
    updatedAt: 0,
  };
}

it('从月末切换到相邻月份，并能跨年后返回传入的今日', () => {
  render(<ReleaseMonth today='2028-01-31' items={[]} />);

  fireEvent.click(screen.getByRole('button', { name: '下个月' }));
  expect(screen.getByRole('heading', { name: '2028年2月' })).toBeVisible();
  expect(screen.getByRole('button', { name: /2月29日/ })).toBeVisible();
  expect(screen.getByText('本月暂无上映安排')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: '上个月' }));
  fireEvent.click(screen.getByRole('button', { name: '上个月' }));
  expect(screen.getByRole('heading', { name: '2027年12月' })).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: '回到今天' }));
  const today = screen.getByRole('button', { name: /1月31日/ });
  expect(today).toHaveAttribute('aria-current', 'date');
  expect(today).toHaveAttribute('aria-pressed', 'true');
});

it('选择日期后列出当天所有作品，并为每个片名生成站内搜索链接', () => {
  const titles = ['小城', 'A&B / 第二部', '山海之间'];
  const items = titles.map((title) => movie(title, '2026-12-02'));
  render(
    <ReleaseMonth
      items={[movie('昨日上映', '2026-12-01'), ...items]}
      today='2026-12-01'
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: /12月2日.*3 部/ }));
  expect(screen.getAllByRole('link')).toHaveLength(titles.length);
  for (const title of titles) {
    expect(screen.getByRole('link', { name: title })).toHaveAttribute(
      'href',
      `/search?q=${encodeURIComponent(title)}`,
    );
  }

  fireEvent.click(screen.getByRole('button', { name: /12月3日/ }));
  expect(screen.getByText('当天暂无上映安排')).toBeVisible();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});

it('首次打开下个月的匹配排期，回到今天后显示空片单', () => {
  const items = ['晚风', '初雪'].map((title) => ({
    ...movie(title, '2027-01-08'),
    id: 'legacy-id',
  }));
  const errors = jest.spyOn(console, 'error');
  try {
    render(<ReleaseMonth items={items} today='2026-12-31' />);
    expect(screen.getByRole('heading', { name: '2027年1月' })).toBeVisible();
    expect(screen.getByRole('button', { name: /1月8日/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('link', { name: '晚风' })).toBeVisible();
    expect(screen.getByRole('link', { name: '初雪' })).toBeVisible();
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/);

    fireEvent.click(screen.getByRole('button', { name: '回到今天' }));
    expect(screen.getByRole('button', { name: /12月31日/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('本月暂无上映安排')).toBeVisible();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  } finally {
    errors.mockRestore();
  }
});
