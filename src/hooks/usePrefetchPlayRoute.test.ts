import { renderHook } from '@testing-library/react';

import { preloadPlayerModules } from '@/lib/media/artplayer-loader';

import {
  resetPrefetchPlayRouteForTests,
  triggerPlayRoutePrefetch,
  usePrefetchPlayRoute,
} from './usePrefetchPlayRoute';

const mockPrefetch = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    prefetch: mockPrefetch,
  }),
}));

jest.mock('@/lib/media/artplayer-loader', () => ({
  preloadPlayerModules: jest.fn(),
}));

describe('usePrefetchPlayRoute', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockPrefetch.mockReset();
    jest.mocked(preloadPlayerModules).mockReset();
    resetPrefetchPlayRouteForTests();
  });

  afterEach(() => {
    jest.useRealTimers();
    Reflect.deleteProperty(navigator, 'connection');
  });

  test('preloads static player modules once after idle delay without prefetching /play RSC', () => {
    const first = renderHook(() => usePrefetchPlayRoute());
    expect(preloadPlayerModules).not.toHaveBeenCalled();
    expect(mockPrefetch).not.toHaveBeenCalled();

    jest.advanceTimersByTime(800);
    expect(preloadPlayerModules).toHaveBeenCalledTimes(1);
    expect(mockPrefetch).not.toHaveBeenCalled();

    first.unmount();

    renderHook(() => usePrefetchPlayRoute());
    jest.advanceTimersByTime(2000);
    expect(preloadPlayerModules).toHaveBeenCalledTimes(1);
    expect(mockPrefetch).not.toHaveBeenCalled();
  });

  test('cancels pending preload when unmounted before idle fires', () => {
    const { unmount } = renderHook(() => usePrefetchPlayRoute());
    unmount();

    jest.advanceTimersByTime(2000);
    expect(preloadPlayerModules).not.toHaveBeenCalled();
    expect(mockPrefetch).not.toHaveBeenCalled();
  });

  test('skips preload when browser saveData is enabled', () => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: true },
    });

    renderHook(() => usePrefetchPlayRoute());
    jest.advanceTimersByTime(2000);
    expect(preloadPlayerModules).not.toHaveBeenCalled();
    expect(mockPrefetch).not.toHaveBeenCalled();
  });

  test('skips preload when disabled and triggers once when enabled or hovered', () => {
    const disabled = renderHook(() => usePrefetchPlayRoute(false));
    jest.advanceTimersByTime(2000);
    expect(preloadPlayerModules).not.toHaveBeenCalled();
    disabled.unmount();

    triggerPlayRoutePrefetch({ prefetch: mockPrefetch });
    expect(preloadPlayerModules).toHaveBeenCalledTimes(1);
    expect(mockPrefetch).not.toHaveBeenCalled();

    triggerPlayRoutePrefetch({ prefetch: mockPrefetch });
    expect(preloadPlayerModules).toHaveBeenCalledTimes(1);
  });
});
