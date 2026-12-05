import { renderHook } from '@testing-library/react';

import {
  PLAY_ROUTE_PREFETCH_TTL_MS,
  resetPrefetchPlayRouteForTests,
  usePrefetchPlayRoute,
} from './usePrefetchPlayRoute';

const mockPrefetch = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    prefetch: mockPrefetch,
  }),
}));

describe('usePrefetchPlayRoute', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockPrefetch.mockReset();
    resetPrefetchPlayRouteForTests();
  });

  afterEach(() => {
    jest.useRealTimers();
    Reflect.deleteProperty(navigator, 'connection');
  });

  test('prefetches /play once after idle delay and does not repeat on remount', () => {
    const first = renderHook(() => usePrefetchPlayRoute());
    expect(mockPrefetch).not.toHaveBeenCalled();

    jest.advanceTimersByTime(800);
    expect(mockPrefetch).toHaveBeenCalledTimes(1);
    expect(mockPrefetch).toHaveBeenCalledWith('/play');

    first.unmount();

    renderHook(() => usePrefetchPlayRoute());
    jest.advanceTimersByTime(2000);
    expect(mockPrefetch).toHaveBeenCalledTimes(1);
  });

  test('cancels pending prefetch when unmounted before idle fires', () => {
    const { unmount } = renderHook(() => usePrefetchPlayRoute());
    unmount();

    jest.advanceTimersByTime(2000);
    expect(mockPrefetch).not.toHaveBeenCalled();
  });

  test('skips prefetch when browser saveData is enabled', () => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: true },
    });

    renderHook(() => usePrefetchPlayRoute());
    jest.advanceTimersByTime(2000);
    expect(mockPrefetch).not.toHaveBeenCalled();
  });

  test('skips prefetch when disabled and refreshes after dynamic cache TTL', () => {
    const disabled = renderHook(() => usePrefetchPlayRoute(false));
    jest.advanceTimersByTime(2000);
    expect(mockPrefetch).not.toHaveBeenCalled();
    disabled.unmount();

    const first = renderHook(() => usePrefetchPlayRoute(true));
    jest.advanceTimersByTime(800);
    expect(mockPrefetch).toHaveBeenCalledTimes(1);
    first.unmount();

    jest.advanceTimersByTime(PLAY_ROUTE_PREFETCH_TTL_MS + 1000);
    renderHook(() => usePrefetchPlayRoute(true));
    jest.advanceTimersByTime(800);
    expect(mockPrefetch).toHaveBeenCalledTimes(2);
  });
});
