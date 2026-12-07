import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { clearUserCache } from '@/lib/db.client';

import HeaderHistoryPanel from './HeaderHistoryPanel';

const mockPlayRecords = {
  'src1+ep1': {
    title: '历史剧一',
    source_name: '源一',
    cover: 'https://img/hist1.jpg',
    year: '2026',
    index: 3,
    total_episodes: 20,
    play_time: 600,
    total_time: 1200,
    save_time: Date.now(),
    search_title: '',
  },
  'src2+ep2': {
    title: '历史剧二',
    source_name: '源二',
    cover: 'https://img/hist2.jpg',
    year: '2025',
    index: 1,
    total_episodes: 1,
    play_time: 300,
    total_time: 0,
    save_time: 1700000000000,
    search_title: '',
  },
};

const mockFavorites = {
  'src3+ep3': {
    title: '在追剧一',
    source_name: '源三',
    cover: 'https://img/fav1.jpg',
    year: '2026',
    total_episodes: 12,
    save_time: 1700000002000,
    search_title: '',
  },
};

// jsdom 无 fetch：按接口返回构造好的播放记录与收藏
beforeEach(() => {
  document.cookie = `user_auth=${encodeURIComponent(
    JSON.stringify({ username: 'history-tester' }),
  )}; path=/`;
  clearUserCache();
  global.fetch = jest.fn((input: unknown) => {
    const url = String(input);
    if (url.includes('/api/playrecords')) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve(mockPlayRecords),
      } as unknown as Response);
    }
    if (url.includes('/api/favorites')) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve(mockFavorites),
      } as unknown as Response);
    }
    return Promise.resolve({ ok: false } as unknown as Response);
  }) as jest.Mock;
});

afterEach(() => {
  clearUserCache();
  document.cookie = 'user_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  jest.restoreAllMocks();
});

function openPanel() {
  const { container } = render(<HeaderHistoryPanel />);
  // 悬停触发器：150ms 延迟后打开面板
  fireEvent.mouseEnter(container.firstElementChild as Element);
  return container;
}

it('hover 打开面板并渲染历史 tab 的继续观看列表', async () => {
  openPanel();

  const panel = await screen.findByTestId('header-history-panel');
  expect(panel).toBeInTheDocument();

  expect(await screen.findByText('历史剧一')).toBeInTheDocument();
  // 爱奇艺式行：右侧「第N集 已看N%」+ 图角标集数
  expect(screen.getByText('第3集 已看50%')).toBeInTheDocument();
  expect(screen.getByText('共 20 集')).toBeInTheDocument();
  expect(screen.getByText('历史剧二')).toBeInTheDocument();
  // 「今天/更早」两个时间分组都渲染（剧一今天看过，剧二更早）
  expect(screen.getByText('今天')).toBeInTheDocument();
  expect(screen.getByText('更早')).toBeInTheDocument();
});

it('切换到在追 tab 渲染收藏列表', async () => {
  openPanel();

  await screen.findByTestId('header-history-panel');
  await screen.findByText('历史剧一');

  fireEvent.click(screen.getByRole('button', { name: '在追' }));
  expect(await screen.findByText('在追剧一')).toBeInTheDocument();
  // 右侧灰字年份 + 图角标集数
  expect(screen.getByText('2026')).toBeInTheDocument();
  expect(screen.getByText('共 12 集')).toBeInTheDocument();
  // 历史 tab 内容隐藏
  expect(screen.queryByText('历史剧一')).not.toBeInTheDocument();
});

it('历史行带播放进度条且链接指向播放页', async () => {
  openPanel();

  const row = (await screen.findByText('历史剧一')).closest(
    'a',
  ) as HTMLAnchorElement;
  expect(row.getAttribute('href')).toContain('/play?source=src1&id=ep1');
  expect(row.getAttribute('href')).toContain(
    'title=%E5%8E%86%E5%8F%B2%E5%89%A7%E4%B8%80',
  );
  // 50% 进度 → 绿色进度条宽度 50%
  const bar = row.querySelector('.bg-\\[\\#00b84d\\]') as HTMLElement;
  expect(bar).not.toBeNull();
  expect(bar.style.width).toBe('50%');
});

it('空数据时展示空态文案', async () => {
  (global.fetch as jest.Mock).mockImplementation((input: unknown) => {
    const url = String(input);
    const empty = { ok: true, json: () => Promise.resolve({}) };
    if (url.includes('/api/playrecords') || url.includes('/api/favorites')) {
      return Promise.resolve(empty) as unknown as Response;
    }
    return Promise.resolve({ ok: false }) as unknown as Response;
  });

  openPanel();

  await screen.findByTestId('header-history-panel');
  expect(await screen.findByText('暂无观看历史')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '在追' }));
  expect(await screen.findByText('还没有在追的内容')).toBeInTheDocument();
});

it('访客态 hover 打开面板直接读取浏览器本地缓存且不发请求', async () => {
  localStorage.clear();
  const { saveGuestPlayRecord } = await import('@/lib/guest-play-records');
  saveGuestPlayRecord('mtzy.me', 'g1', {
    title: '访客本地剧',
    source_name: '奶茶',
    cover: 'https://img/guest.jpg',
    year: '2026',
    index: 2,
    total_episodes: 16,
    play_time: 450,
    total_time: 900,
    save_time: Date.now(),
    search_title: '访客本地剧',
  });

  (global.fetch as jest.Mock).mockClear();
  const { container } = render(<HeaderHistoryPanel guest />);
  fireEvent.mouseEnter(container.firstElementChild as Element);

  expect(await screen.findByTestId('header-history-panel')).toBeInTheDocument();
  expect(await screen.findByText('访客本地剧')).toBeInTheDocument();
  expect(screen.getByText('第2集 已看50%')).toBeInTheDocument();
  expect(
    screen.getByText('记录暂存于本机，登录后可云端同步'),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '在追' }));
  expect(screen.getByText('登录后可收藏追剧')).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
  localStorage.clear();
});

it('登录态 30s 软新鲜期内重复 hover 不重发 /api/playrecords 与 /api/favorites', async () => {
  const { container } = render(<HeaderHistoryPanel />);
  fireEvent.mouseEnter(container.firstElementChild as Element);

  await screen.findByText('历史剧一');
  expect(global.fetch).toHaveBeenCalledTimes(2);

  fireEvent.mouseLeave(container.firstElementChild as Element);
  fireEvent.mouseEnter(container.firstElementChild as Element);
  await screen.findByTestId('header-history-panel');
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

export {};
