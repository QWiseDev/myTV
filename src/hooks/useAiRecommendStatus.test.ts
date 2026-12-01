import { act, renderHook } from '@testing-library/react';

import { useAiRecommendStatus } from './useAiRecommendStatus';

describe('useAiRecommendStatus', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
    localStorage.clear();
  });

  it('keeps AI recommendations disabled for unauthorized users', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
    } as Response);

    const { result } = renderHook(() => useAiRecommendStatus());

    expect(result.current).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(2000);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current).toBe(false);
    expect(global.fetch).toHaveBeenCalledWith('/api/ai-recommend/status');
    expect(
      JSON.parse(localStorage.getItem('home_ai_status_cache_v2') || '{}'),
    ).toEqual(expect.objectContaining({ enabled: false }));
  });

  it('uses cached status without calling the status endpoint', () => {
    localStorage.setItem(
      'home_ai_status_cache_v2',
      JSON.stringify({
        enabled: true,
        authKey: 'anonymous',
        timestamp: Date.now(),
      }),
    );
    global.fetch = jest.fn();

    const { result } = renderHook(() => useAiRecommendStatus());

    expect(result.current).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('refreshes cached access without an account binding', async () => {
    localStorage.setItem(
      'home_ai_status_cache_v2',
      JSON.stringify({
        enabled: true,
        timestamp: Date.now(),
      }),
    );
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ enabled: true }),
    } as Response);

    const { result } = renderHook(() =>
      useAiRecommendStatus({ immediate: true }),
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalledWith('/api/ai-recommend/status');
    expect(result.current).toBe(true);
  });

  it('rechecks cached enabled status at expiry while the page stays mounted', async () => {
    localStorage.setItem(
      'home_ai_status_cache_v2',
      JSON.stringify({
        enabled: true,
        authKey: 'anonymous',
        timestamp: Date.now() - 4 * 60000,
      }),
    );
    global.fetch = jest
      .fn()
      .mockResolvedValue(Response.json({ enabled: false }));
    const { result } = renderHook(() => useAiRecommendStatus());
    expect(result.current).toBe(true);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60000);
    });
    expect(result.current).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('skips status check and returns false when enabled=false', async () => {
    localStorage.setItem(
      'home_ai_status_cache_v2',
      JSON.stringify({
        enabled: true,
        authKey: 'anonymous',
        timestamp: Date.now(),
      }),
    );
    global.fetch = jest.fn();

    const { result } = renderHook(() =>
      useAiRecommendStatus({ enabled: false, immediate: true }),
    );

    await act(async () => {
      jest.advanceTimersByTime(2500);
      await Promise.resolve();
    });

    expect(result.current).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
