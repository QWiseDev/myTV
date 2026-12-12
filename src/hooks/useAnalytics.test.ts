import { renderHook } from '@testing-library/react';

import { useAnalytics } from './useAnalytics';
import { useVideoAnalytics } from './useVideoAnalytics';

const originalClarity = window.clarity;
const clarity = jest.fn();

beforeEach(() => {
  window.clarity = clarity;
});

afterEach(() => {
  window.clarity = originalClarity;
  clarity.mockClear();
  jest.useRealTimers();
});

test('解构后的埋点方法保留实例、默认值和搜索词脱敏', () => {
  const { result, rerender } = renderHook(useAnalytics);
  const { trackSearch, trackFeatureUsage, isReady } = result.current;
  rerender();
  expect(result.current.trackSearch).toBe(trackSearch);
  expect(isReady()).toBeTruthy();
  trackSearch({ query: '测试影片', resultsCount: 3 });
  trackFeatureUsage('search_filter');
  expect(clarity).toHaveBeenCalledWith(
    'event',
    'search',
    expect.objectContaining({
      query: expect.stringMatching(/^h:/),
      results_count: 3,
      search_type: 'general',
    }),
  );
  expect(clarity).toHaveBeenCalledWith(
    'event',
    'feature_usage',
    expect.objectContaining({
      feature_name: 'search_filter',
      used: true,
    }),
  );
});

test('暂停不计入观看时间，继续播放后单次和累计时长分开计算', () => {
  jest.useFakeTimers();
  const { result, unmount } = renderHook(() =>
    useVideoAnalytics({ videoId: 'demo', videoTitle: '测试影片' }),
  );
  result.current.trackPlay();
  jest.advanceTimersByTime(1200);
  result.current.trackPause();
  jest.advanceTimersByTime(500);
  expect(result.current.getCurrentSessionTime()).toBe(0);
  result.current.trackPlay();
  jest.advanceTimersByTime(800);
  expect(result.current.getCurrentSessionTime()).toBe(800);
  expect(result.current.getTotalWatchTime()).toBe(2000);
  result.current.trackPause();
  jest.advanceTimersByTime(500);
  result.current.trackComplete();
  expect(clarity).toHaveBeenLastCalledWith(
    'event',
    'video_complete',
    expect.objectContaining({ total_duration: 2000 }),
  );
  unmount();
  expect(clarity.mock.calls.map((call) => call[1])).toEqual([
    'video_play',
    'video_pause',
    'video_play',
    'video_pause',
    'video_complete',
  ]);
});
