import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import {
  readGuestPlayRecords,
  saveGuestPlayRecord,
} from '@/lib/guest-play-records';
import {
  addGuestSearchHistory,
  readGuestSearchHistory,
} from '@/lib/guest-search-history';

import GuestCacheMergePrompt from './GuestCacheMergePrompt';

let mockPathname = '/';

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

const mockSyncPlayRecords = jest.fn().mockResolvedValue(undefined);
const mockSyncSearchHistory = jest.fn();

jest.mock('@/lib/db.client', () => ({
  syncAuthoritativePlayRecords: (...args: unknown[]) =>
    mockSyncPlayRecords(...args),
  syncAuthoritativeSearchHistory: (...args: unknown[]) =>
    mockSyncSearchHistory(...args),
}));

function setLoggedInCookie(username: string) {
  document.cookie = `user_auth=${encodeURIComponent(
    JSON.stringify({ username, role: 'user', timestamp: Date.now() }),
  )}; path=/`;
}

function clearCookies() {
  document.cookie = 'user_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
}

describe('GuestCacheMergePrompt 登录后合并弹窗', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    mockPathname = '/';
    localStorage.clear();
    sessionStorage.clear();
    clearCookies();
    mockSyncPlayRecords.mockClear();
    mockSyncSearchHistory.mockClear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    localStorage.clear();
    sessionStorage.clear();
    clearCookies();
  });

  it('登录后检测到本地播放记录与搜索历史时弹窗，确认合并后清理本地缓存并同步客户端快照', async () => {
    setLoggedInCookie('alice');
    saveGuestPlayRecord('mtzy.me', 'v1', {
      title: '本地影片一',
      source_name: '奶茶',
      cover: 'https://img/1.jpg',
      year: '2026',
      index: 2,
      total_episodes: 10,
      play_time: 200,
      total_time: 1000,
      save_time: Date.now(),
      search_title: '本地影片一',
    });
    addGuestSearchHistory('杀手');

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        playRecords: {
          merged: 1,
          skipped: 0,
          records: {
            'mtzy.me+v1': { title: '本地影片一' },
          },
        },
        searchHistory: {
          merged: 1,
          history: ['杀手'],
        },
      }),
    }) as unknown as typeof fetch;

    render(<GuestCacheMergePrompt />);

    expect(
      await screen.findByTestId('guest-cache-merge-modal'),
    ).toBeInTheDocument();
    expect(screen.getByText('本地影片一')).toBeInTheDocument();
    expect(screen.getByText('杀手')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /合并并清理本地缓存/ }));

    await waitFor(() => {
      expect(readGuestPlayRecords()).toEqual({});
      expect(readGuestSearchHistory()).toEqual([]);
    });
    expect(mockSyncPlayRecords).toHaveBeenCalledTimes(1);
    expect(mockSyncSearchHistory).toHaveBeenCalledWith(['杀手']);
  });

  it('合并请求失败时保留本地缓存并展示错误提示', async () => {
    setLoggedInCookie('alice');
    addGuestSearchHistory('保留词');

    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: '服务器异常' }),
    }) as unknown as typeof fetch;

    render(<GuestCacheMergePrompt />);
    await screen.findByTestId('guest-cache-merge-modal');

    fireEvent.click(screen.getByRole('button', { name: /合并并清理本地缓存/ }));

    expect(await screen.findByText('服务器异常')).toBeInTheDocument();
    expect(readGuestSearchHistory()).toEqual(['保留词']);
  });

  it('点击「不合并，直接清理」清空本地缓存且不发合并请求', async () => {
    setLoggedInCookie('alice');
    addGuestSearchHistory('清理词');
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<GuestCacheMergePrompt />);
    await screen.findByTestId('guest-cache-merge-modal');

    fireEvent.click(screen.getByRole('button', { name: /不合并，直接清理/ }));

    expect(readGuestSearchHistory()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
