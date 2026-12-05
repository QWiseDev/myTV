import { clearAllCache } from '@/lib/api-cache.client';

import { prefetchPlayTarget } from './play-prefetch.client';

const mockPreloadPlayerModules = jest.fn();

jest.mock('@/app/play/utils/artplayerLoader', () => ({
  preloadPlayerModules: () => mockPreloadPlayerModules(),
}));

describe('prefetchPlayTarget', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    clearAllCache();
    mockPreloadPlayerModules.mockReset();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ results: [] }),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    Reflect.deleteProperty(navigator, 'connection');
  });

  it('preloads player modules and warms /api/detail when source and id are present', () => {
    prefetchPlayTarget('/play?source=mtzy.me&id=12345&title=测试影片');

    expect(mockPreloadPlayerModules).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toBe(
      '/api/detail?source=mtzy.me&id=12345',
    );
  });

  it('warms /api/search with exact key order matching useSourceInitialization when source/id are absent', () => {
    prefetchPlayTarget(
      '?title=%E8%AF%AF%E6%9D%80%E7%9E%92%E5%A4%A9%E8%AE%B03&year=2026&stype=movie',
    );

    expect(mockPreloadPlayerModules).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const url = decodeURIComponent(
      String((global.fetch as jest.Mock).mock.calls[0][0]),
    );
    expect(url).toBe(
      '/api/search?q=误杀瞒天记3&mode=exact&title=误杀瞒天记3&year=2026&type=movie',
    );
  });

  it('ignores non-play urls and respects saveData', () => {
    prefetchPlayTarget('/live?source=cctv&id=1');
    expect(mockPreloadPlayerModules).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: true },
    });
    prefetchPlayTarget('/play?source=mtzy.me&id=12345');
    expect(mockPreloadPlayerModules).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
