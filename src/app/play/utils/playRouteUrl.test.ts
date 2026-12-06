import { replacePlayPageUrl } from '@/lib/play-navigation';

import { syncPlayRouteUrl } from './playRouteUrl';

jest.mock('@/lib/play-navigation', () => ({
  replacePlayPageUrl: jest.fn(),
}));

const mockedReplacePlayPageUrl = replacePlayPageUrl as jest.MockedFunction<
  typeof replacePlayPageUrl
>;

describe('syncPlayRouteUrl', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test('writes core params, strips legacy/temp params, and preserves unrelated query params', () => {
    const result = syncPlayRouteUrl({
      baseUrl:
        'https://example.com/play?source=old&id=1&poster=https://img/a.jpg&prefer=true&fsource=fb&fid=99&stype=tv',
      source: 'site-b',
      id: 'vid-2',
      title: '测试剧集',
      year: '2025',
      doubanId: 12345,
    });

    expect(result).toBeTruthy();
    const parsed = new URL(result as string);
    expect(parsed.searchParams.get('source')).toBe('site-b');
    expect(parsed.searchParams.get('id')).toBe('vid-2');
    expect(parsed.searchParams.get('title')).toBe('测试剧集');
    expect(parsed.searchParams.get('year')).toBe('2025');
    expect(parsed.searchParams.get('douban_id')).toBe('12345');
    expect(parsed.searchParams.get('stype')).toBe('tv');
    expect(parsed.searchParams.has('poster')).toBe(false);
    expect(parsed.searchParams.has('prefer')).toBe(false);
    expect(parsed.searchParams.has('fsource')).toBe(false);
    expect(parsed.searchParams.has('fid')).toBe(false);
    expect(mockedReplacePlayPageUrl).toHaveBeenCalledWith(result);
  });

  test('removes year and douban_id when empty or non-positive', () => {
    const result = syncPlayRouteUrl({
      baseUrl: 'https://example.com/play?source=a&id=1&year=2024&douban_id=999',
      source: 'site-a',
      id: 'vid-1',
      title: '无年份影片',
      year: '',
      doubanId: 0,
    });

    const parsed = new URL(result as string);
    expect(parsed.searchParams.has('year')).toBe(false);
    expect(parsed.searchParams.has('douban_id')).toBe(false);
  });
});
