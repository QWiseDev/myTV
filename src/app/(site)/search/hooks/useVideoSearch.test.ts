import { act, renderHook } from '@testing-library/react';

import {
  clearVideoSearchCacheForTests,
  useVideoSearch,
} from './useVideoSearch';

class SearchStream {
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  close = jest.fn();

  send(payload: object) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

const originalEventSource = window.EventSource;
const streams: SearchStream[] = [];
const handleSearch = jest.fn();

function renderSearch() {
  return renderHook(
    (query: string) =>
      useVideoSearch({
        query,
        revision: 0,
        viewMode: 'all',
        filterAll: { yearOrder: 'none' },
        filterAgg: { yearOrder: 'none' },
        analytics: { handleSearch },
      }),
    { initialProps: '测试' },
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.setItem('fluidSearch', 'true');
  window.EventSource = jest.fn(() => {
    const stream = new SearchStream();
    streams.push(stream);
    return stream;
  }) as unknown as typeof EventSource;
});

afterEach(() => {
  jest.restoreAllMocks();
  window.EventSource = originalEventSource;
  localStorage.removeItem('fluidSearch');
  clearVideoSearchCacheForTests();
  streams.length = 0;
  handleSearch.mockClear();
  jest.useRealTimers();
});

test('普通搜索和缓存回显都保留服务端片源优先级', async () => {
  localStorage.setItem('fluidSearch', 'false');
  const results = [
    { title: '测试', source: 'preferred', year: '2022' },
    { title: '测试', source: 'other', year: '2026' },
  ];
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(Response.json({ results }));
  const first = renderSearch();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  expect(first.result.current.searchResults).toEqual(results);
  first.unmount();
  expect(renderSearch().result.current.searchResults).toEqual(results);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test.each(['complete', 'error'])(
  '%s 在定时器触发前只刷入一次剩余结果',
  (end) => {
    const { result } = renderSearch();
    const stream = streams[0];
    const results = [
      { title: '测试', year: 'unknown' },
      { title: '测试', year: '2025' },
    ];
    act(() => {
      stream.send({ type: 'source_result', results });
      if (end === 'complete')
        stream.send({ type: 'complete', totalResults: 2 });
      else stream.onerror?.();
    });
    expect(result.current.searchResults).toEqual([results[1], results[0]]);
    expect(result.current.isLoading).toBe(false);
    expect(stream.close).toHaveBeenCalledTimes(1);
    expect(handleSearch).toHaveBeenCalledTimes(end === 'complete' ? 1 : 0);
    act(() => jest.advanceTimersByTime(100));
    expect(result.current.searchResults).toHaveLength(2);
  },
);

test('切换搜索词后丢弃旧缓冲和迟到事件，只展示新批次', () => {
  const { result, rerender } = renderSearch();
  const previous = streams[0];
  const stale = { type: 'source_result', results: [{ title: '旧片' }] };
  act(() => previous.send(stale));
  rerender('新片');
  expect(previous.close).toHaveBeenCalledTimes(1);
  act(() => {
    previous.send(stale);
    streams[1].send({ type: 'source_result', results: [{ title: '新片' }] });
    jest.advanceTimersByTime(100);
  });
  expect(result.current.searchResults).toEqual([{ title: '新片' }]);
});
