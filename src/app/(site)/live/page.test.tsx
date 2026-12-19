import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import LivePage from './page';

const mockCreatePlayer = jest.fn();
jest.mock('artplayer', () => ({
  __esModule: true,
  default: function (options: unknown) {
    return mockCreatePlayer(options);
  },
}));
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: jest.fn() }),
}));
jest.mock('@/lib/db.client', () => ({
  getAllFavorites: jest.fn().mockResolvedValue({}),
  generateStorageKey: (source: string, id: string) => source + '+' + id,
  subscribeToDataUpdates: jest.fn(() => jest.fn()),
}));

test('重复选择正常频道保持播放，媒体异常可重试，也能切换其他频道', async () => {
  const channels = ['A', 'B'].map((id) => ({
    id,
    name: `频道 ${id}`,
    group: '新闻',
    url: `https://live.test/${id}.m3u8`,
  }));
  jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
    const data =
      String(url) === '/api/live/data'
        ? [{ key: 'source', name: '直播源' }]
        : channels;
    return Response.json(
      String(url).includes('/epg?')
        ? { success: false }
        : { success: true, data },
    );
  });
  const createPlayer = () => ({
    video: document.createElement('video'),
    on: jest.fn(),
    off: jest.fn(),
    destroy: jest.fn(),
  });
  mockCreatePlayer.mockImplementation(createPlayer);
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation();
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation();
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value: jest.fn(),
  });
  const { unmount } = render(<LivePage />);
  try {
    const currentButton = await screen.findByRole(
      'button',
      { name: /频道 A/ },
      { timeout: 3000 },
    );
    await waitFor(() => expect(mockCreatePlayer).toHaveBeenCalledTimes(1));
    const player = mockCreatePlayer.mock.results[0].value;
    fireEvent.click(currentButton);
    expect(player.destroy).not.toHaveBeenCalled();
    expect(mockCreatePlayer).toHaveBeenCalledTimes(1);

    Object.defineProperty(player.video, 'error', { value: { code: 2 } });
    fireEvent.click(currentButton);
    await waitFor(() => expect(mockCreatePlayer).toHaveBeenCalledTimes(2));
    expect(player.destroy).toHaveBeenCalledTimes(1);
    expect(mockCreatePlayer.mock.calls[1][0].url).toBe(
      mockCreatePlayer.mock.calls[0][0].url,
    );

    fireEvent.click(screen.getByRole('button', { name: /频道 B/ }));
    await waitFor(() => expect(mockCreatePlayer).toHaveBeenCalledTimes(3));
    expect(mockCreatePlayer.mock.calls[2][0].url).toContain(
      encodeURIComponent(channels[1].url),
    );
  } finally {
    unmount();
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
    jest.restoreAllMocks();
  }
});
