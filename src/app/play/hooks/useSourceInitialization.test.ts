import { renderHook, waitFor } from '@testing-library/react';
import { act } from 'react';

import { cachedGet } from '@/lib/api-cache.client';
import type { SearchResult } from '@/lib/types';

import type { UseSourceInitializationParams } from './useSourceInitialization';
import { useSourceInitialization } from './useSourceInitialization';

jest.mock('@/lib/api-cache.client', () => ({
  cachedGet: jest.fn(),
}));

jest.mock('../utils/sourcePreference', () => ({
  ...jest.requireActual('../utils/sourcePreference'),
  preferBestSource: jest.fn(async (sources) => sources[0]),
}));

const mockedCachedGet = cachedGet as jest.MockedFunction<typeof cachedGet>;

const mockCachedResult = <T>(value: T): T => value;

const detail: SearchResult = {
  id: 'video-1',
  source: 'site-a',
  source_name: '站点 A',
  title: '测试影片',
  year: '2024',
  poster: 'https://example.com/poster.jpg',
  episodes: ['https://example.com/ep1.m3u8'],
  episodes_titles: ['第 1 集'],
  type_name: '剧情',
  douban_id: 123,
};

function createParams(
  overrides: Partial<UseSourceInitializationParams> = {},
): UseSourceInitializationParams {
  return {
    currentSource: 'site-a',
    currentId: 'video-1',
    videoTitle: '测试影片',
    searchTitle: '测试影片',
    searchType: 'tv',
    optimizationEnabled: true,
    deviceInfo: {
      userAgent: 'jest',
      isIOS: false,
      isIOS13: false,
      isMobile: false,
    },
    setCurrentSource: jest.fn(),
    setCurrentId: jest.fn(),
    setVideoTitle: jest.fn(),
    setVideoYear: jest.fn(),
    setVideoCover: jest.fn(),
    setVideoDoubanId: jest.fn(),
    videoTitleRef: { current: '测试影片' },
    videoYearRef: { current: '2024' },
    videoDoubanIdRef: { current: 123 },
    setDetail: jest.fn(),
    setAvailableSources: jest.fn(),
    setCurrentEpisodeIndex: jest.fn(),
    currentEpisodeIndexRef: { current: 0 },
    setLoading: jest.fn(),
    setError: jest.fn(),
    setLoadingStage: jest.fn(),
    setLoadingMessage: jest.fn(),
    setSourceSearchLoading: jest.fn(),
    setSourceSearchError: jest.fn(),
    setSpeedTestProgress: jest.fn(),
    errorHandler: { handleError: jest.fn() },
    ...overrides,
  };
}

describe('useSourceInitialization', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockedCachedGet.mockImplementation(async (url) => {
      if (url === '/api/detail') {
        return mockCachedResult(detail);
      }
      if (url === '/api/search') {
        return mockCachedResult({ results: [] });
      }
      throw new Error(`unexpected url: ${url}`);
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  test('loads explicit source detail without eager background search until loadAvailableSources is invoked', async () => {
    const params = createParams();

    const { result } = renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setDetail).toHaveBeenCalledWith(detail);
    });

    expect(mockedCachedGet).toHaveBeenCalledWith('/api/detail', {
      source: 'site-a',
      id: 'video-1',
    });
    expect(mockedCachedGet).not.toHaveBeenCalledWith(
      '/api/search',
      expect.anything(),
    );

    await act(async () => {
      await result.current.loadAvailableSources();
    });

    expect(mockedCachedGet).toHaveBeenCalledWith('/api/search', {
      q: '测试影片',
      mode: 'exact',
      title: '测试影片',
      year: '2024',
      type: 'tv',
    });
  });

  test('lazy loadAvailableSources merges other sites after explicit detail init', async () => {
    const otherSource: SearchResult = {
      ...detail,
      id: 'video-2',
      source: 'site-b',
      source_name: '站点 B',
    };
    mockedCachedGet.mockImplementation(async (url) => {
      if (url === '/api/detail') {
        return mockCachedResult(detail);
      }
      if (url === '/api/search') {
        return mockCachedResult({ results: [otherSource] });
      }
      throw new Error(`unexpected url: ${url}`);
    });
    const params = createParams();

    const { result } = renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setDetail).toHaveBeenCalledWith(detail);
    });
    expect(mockedCachedGet).not.toHaveBeenCalledWith(
      '/api/search',
      expect.anything(),
    );

    await act(async () => {
      await result.current.loadAvailableSources();
    });

    expect(mockedCachedGet).toHaveBeenCalledWith('/api/search', {
      q: '测试影片',
      mode: 'exact',
      title: '测试影片',
      year: '2024',
      type: 'tv',
    });
    await waitFor(() => {
      expect(params.setAvailableSources).toHaveBeenLastCalledWith([
        detail,
        otherSource,
      ]);
    });
  });

  test('skips reinitialization and exits loading when route params already match current detail', async () => {
    const switchedDetail: SearchResult = {
      ...detail,
      id: 'video-2',
      source: 'site-b',
      source_name: '站点 B',
    };
    const params = createParams({
      currentSource: 'site-b',
      currentId: 'video-2',
      currentSourceRef: { current: 'site-b' },
      currentIdRef: { current: 'video-2' },
      detailRef: { current: switchedDetail },
    });

    const { result } = renderHook(() => useSourceInitialization(params));

    await act(async () => {
      await Promise.resolve();
    });

    expect(params.setLoading).toHaveBeenCalledWith(false);
    expect(params.setAvailableSources).not.toHaveBeenCalled();
    expect(mockedCachedGet).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.loadAvailableSources();
    });

    expect(mockedCachedGet).toHaveBeenCalledWith('/api/search', {
      q: '测试影片',
      mode: 'exact',
      title: '测试影片',
      year: '2024',
      type: 'tv',
    });
  });

  test('shows an error when title search finds no playable source', async () => {
    const params = createParams({
      currentSource: '',
      currentId: '',
      videoTitle: '魔法姐妹露露特莉莉',
      searchTitle: '魔法姐妹露露特莉莉',
      searchType: '',
      videoTitleRef: { current: '魔法姐妹露露特莉莉' },
      videoYearRef: { current: '2026' },
      videoDoubanIdRef: { current: 501796 },
    });

    renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setError).toHaveBeenCalledWith('未找到匹配结果');
    });

    expect(params.errorHandler.handleError).toHaveBeenCalledWith(
      expect.objectContaining({ message: '未找到匹配结果' }),
    );
    expect(params.setLoading).toHaveBeenLastCalledWith(false);
  });

  test('keeps fallback metadata when explicit source detail has empty title', async () => {
    const emptyTitleDetail: SearchResult = {
      ...detail,
      title: '',
      year: '',
      douban_id: 0,
    };
    mockedCachedGet.mockImplementation(async (url) => {
      if (url === '/api/detail') {
        return mockCachedResult(emptyTitleDetail);
      }
      if (url === '/api/search') {
        return mockCachedResult({ results: [] });
      }
      throw new Error(`unexpected url: ${url}`);
    });
    window.history.replaceState(
      {},
      '',
      '/play?source=site-a&id=video-1&title=&year=2024&stitle=%E8%8E%AB%E7%A6%BB&stype=tv',
    );
    const params = createParams({
      videoTitle: '',
      searchTitle: '莫离',
      fallbackTitle: '历史标题',
      fallbackDoubanId: 456,
      videoTitleRef: { current: '' },
      videoYearRef: { current: '2024' },
      videoDoubanIdRef: { current: 0 },
    });

    renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setVideoTitle).toHaveBeenCalledWith('历史标题');
    });

    expect(params.setVideoDoubanId).toHaveBeenCalledWith(456);
    expect(window.location.search).toContain(
      'title=%E5%8E%86%E5%8F%B2%E6%A0%87%E9%A2%98',
    );
    expect(window.location.search).toContain('douban_id=456');
  });

  test('keeps route poster as fallback cover during explicit source initialization', async () => {
    const routePoster =
      'https://img1.doubanio.com/view/photo/s_ratio_poster/public/p2884182275.jpg';
    const params = createParams({
      fallbackCover: routePoster,
    });

    renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setDetail).toHaveBeenCalledWith({
        ...detail,
        poster: routePoster,
      });
    });

    expect(params.setVideoCover).toHaveBeenCalledWith(routePoster);
    // 封面仍作为 fallbackCover 生效，但不再写进地址栏
    expect(new URL(window.location.href).searchParams.get('poster')).toBeNull();
  });

  test('prioritizes explicit URL source and id even when prefer=true and optimizationEnabled=true', async () => {
    const requestedDetail: SearchResult = {
      ...detail,
      id: '39394',
      source: 'site-requested',
      source_name: '链接指定源',
    };
    const otherSource: SearchResult = {
      ...detail,
      id: 'other-1',
      source: 'dyttzyapi.com',
      source_name: '电影天堂',
    };
    mockedCachedGet.mockImplementation(async (url, queryParams) => {
      if (url === '/api/detail') {
        expect(queryParams).toEqual({
          source: 'site-requested',
          id: '39394',
        });
        return mockCachedResult(requestedDetail);
      }
      if (url === '/api/search') {
        return mockCachedResult({ results: [otherSource] });
      }
      throw new Error(`unexpected url: ${url}`);
    });
    const params = createParams({
      currentSource: 'site-requested',
      currentId: '39394',
      optimizationEnabled: true,
    });

    renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setDetail).toHaveBeenCalledWith(requestedDetail);
    });
    expect(params.setCurrentSource).toHaveBeenCalledWith('site-requested');
    expect(params.setCurrentId).toHaveBeenCalledWith('39394');
    // 就绪后直接结束加载，不再人为阻塞 1000ms
    expect(params.setLoading).toHaveBeenLastCalledWith(false);
  });

  test('isolates adult source (jp98.vip) enrichment to adult group and never mixes regular sources', async () => {
    const adultDetail: SearchResult = {
      id: '39394',
      source: 'jp98.vip',
      source_name: '黄果',
      title: '《裙下之臣：逃出魔窟》',
      year: '2026',
      poster: '',
      episodes: ['https://jp98.vip/ep1.m3u8'],
      episodes_titles: ['第 1 集'],
      type_name: 'AI短剧',
      douban_id: 123,
      adult: true,
    };
    const regularSimilarDrama: SearchResult = {
      id: '999',
      source: 'dyttzyapi.com',
      source_name: '电影天堂',
      title: '裙下之臣',
      year: '2026',
      poster: '',
      episodes: ['https://regular.example/1.m3u8'],
      episodes_titles: ['第 1 集'],
    };
    mockedCachedGet.mockImplementation(async (url, queryParams) => {
      if (url === '/api/detail') {
        return mockCachedResult(adultDetail);
      }
      if (url === '/api/search') {
        // 成人源仅允许搜索 adult 分组，且排除当前源
        expect(queryParams).toEqual(
          expect.objectContaining({
            group: 'adult',
            forSource: 'jp98.vip',
          }),
        );
        return mockCachedResult({ results: [] });
      }
      throw new Error(`unexpected url: ${url}`);
    });
    const params = createParams({
      currentSource: 'jp98.vip',
      currentId: '39394',
      videoTitle: '《裙下之臣：逃出魔窟》',
      searchTitle: '',
      videoTitleRef: { current: '《裙下之臣：逃出魔窟》' },
      videoYearRef: { current: '2026' },
    });

    const { result } = renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setDetail).toHaveBeenCalledWith(adultDetail);
    });
    expect(mockedCachedGet).not.toHaveBeenCalledWith(
      '/api/search',
      expect.anything(),
    );

    await act(async () => {
      await result.current.loadAvailableSources();
    });

    expect(mockedCachedGet).toHaveBeenCalledWith(
      '/api/search',
      expect.objectContaining({ group: 'adult', forSource: 'jp98.vip' }),
    );
    expect(params.setAvailableSources).toHaveBeenCalledTimes(1);
    expect(params.setAvailableSources).toHaveBeenCalledWith([adultDetail]);
    expect(params.setAvailableSources).not.toHaveBeenCalledWith(
      expect.arrayContaining([regularSimilarDrama]),
    );
  });

  test('passes forSource on detail fallback and excludes unrelated similar-named dramas', async () => {
    const similarWrongDrama: SearchResult = {
      id: 'wrong-1',
      source: 'other-site',
      source_name: '其他源',
      title: '裙下之臣',
      year: '2026',
      poster: '',
      episodes: ['https://other.example/1.m3u8'],
      episodes_titles: ['第 1 集'],
    };
    mockedCachedGet.mockImplementation(async (url, queryParams) => {
      if (url === '/api/detail') {
        throw new Error('upstream failed');
      }
      if (url === '/api/search') {
        expect(queryParams).toEqual(
          expect.objectContaining({ forSource: 'jp98.vip' }),
        );
        return mockCachedResult({ results: [similarWrongDrama] });
      }
      throw new Error(`unexpected url: ${url}`);
    });
    const params = createParams({
      currentSource: 'jp98.vip',
      currentId: '39394',
      videoTitle: '《裙下之臣：逃出魔窟》',
      searchTitle: '',
      videoTitleRef: { current: '《裙下之臣：逃出魔窟》' },
      videoYearRef: { current: '2026' },
      searchType: '',
    });

    renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setError).toHaveBeenCalledWith('未找到匹配结果');
    });
    expect(params.setDetail).not.toHaveBeenCalled();
  });

  test('preserves switched source on same route signature but re-initializes on client navigation to another media', async () => {
    const movieADetail: SearchResult = {
      ...detail,
      source: 'site-a',
      id: 'video-1',
      title: '影片A',
    };
    const switchedDetail: SearchResult = {
      ...detail,
      source: 'site-switched',
      id: 'video-switched',
      title: '影片A',
    };
    const movieBDetail: SearchResult = {
      ...detail,
      source: 'site-b',
      id: 'video-2',
      title: '影片B',
    };

    mockedCachedGet.mockImplementation(async (url, queryParams) => {
      if (url === '/api/detail') {
        if (queryParams?.source === 'site-a') {
          return mockCachedResult(movieADetail);
        }
        if (queryParams?.source === 'site-b') {
          return mockCachedResult(movieBDetail);
        }
      }
      if (url === '/api/search') {
        return mockCachedResult({ results: [] });
      }
      throw new Error(`unexpected request: ${url}`);
    });

    const currentSourceRef = { current: 'site-a' };
    const currentIdRef = { current: 'video-1' };
    const detailRef = { current: null as SearchResult | null };

    const initialProps = createParams({
      currentSource: 'site-a',
      currentId: 'video-1',
      videoTitle: '影片A',
      searchTitle: '',
      currentSourceRef,
      currentIdRef,
      detailRef,
      setDetail: jest.fn((next) => {
        detailRef.current = next;
      }),
    });

    const { rerender } = renderHook(
      (props: typeof initialProps) => useSourceInitialization(props),
      { initialProps },
    );

    await waitFor(() => {
      expect(initialProps.setDetail).toHaveBeenCalledWith(movieADetail);
    });

    // 模拟用户手动换源，而外部 routeParams 仍停留在旧签名（非路由依赖触发重渲染）
    currentSourceRef.current = 'site-switched';
    currentIdRef.current = 'video-switched';
    detailRef.current = switchedDetail;
    (initialProps.setDetail as jest.Mock).mockClear();

    rerender({
      ...initialProps,
      optimizationEnabled: true,
    });

    await waitFor(() => {
      expect(initialProps.setLoading).toHaveBeenLastCalledWith(false);
    });
    expect(initialProps.setDetail).not.toHaveBeenCalledWith(movieADetail);

    // 模拟播放页内通过搜索热榜或继续观看进行客户端路由跳转到新影片 B
    rerender({
      ...initialProps,
      currentSource: 'site-b',
      currentId: 'video-2',
      videoTitle: '影片B',
    });

    await waitFor(() => {
      expect(initialProps.setDetail).toHaveBeenCalledWith(movieBDetail);
    });
    expect(initialProps.setCurrentSource).toHaveBeenLastCalledWith('site-b');
    expect(initialProps.setCurrentId).toHaveBeenLastCalledWith('video-2');
  });

  test('does not re-fetch or reorder availableSources when route updates after switching source on a populated list', async () => {
    const sourceA: SearchResult = { ...detail, source: 'site-a', id: 'v1' };
    const sourceB: SearchResult = {
      ...detail,
      source: 'site-b',
      id: 'v2',
      source_name: '站点 B',
    };
    const availableSourcesRef = { current: [sourceA, sourceB] };
    const params = createParams({
      currentSource: 'site-b',
      currentId: 'v2',
      currentSourceRef: { current: 'site-b' },
      currentIdRef: { current: 'v2' },
      detailRef: { current: sourceB },
      availableSourcesRef,
    });

    renderHook(() => useSourceInitialization(params));

    await act(async () => {
      await Promise.resolve();
    });

    expect(params.setLoading).toHaveBeenCalledWith(false);
    expect(mockedCachedGet).not.toHaveBeenCalledWith(
      '/api/search',
      expect.anything(),
    );
    expect(params.setAvailableSources).not.toHaveBeenCalled();
  });

  test('starts playback immediately without waiting for background detail hydration when search result lacks douban_id', async () => {
    const searchResultNoDouban: SearchResult = {
      ...detail,
      source: 'site-search',
      id: 'vid-99',
      douban_id: 0,
      desc: '',
    };
    const hydratedDetail: SearchResult = {
      ...searchResultNoDouban,
      douban_id: 778899,
      desc: '补全后的详细简介',
    };
    let resolveDetail!: (value: SearchResult) => void;
    const detailPromise = new Promise<SearchResult>((resolve) => {
      resolveDetail = resolve;
    });

    mockedCachedGet.mockImplementation(async (url) => {
      if (url === '/api/search') {
        return mockCachedResult({ results: [searchResultNoDouban] });
      }
      if (url === '/api/detail') {
        return detailPromise;
      }
      throw new Error(`unexpected url: ${url}`);
    });

    const params = createParams({
      currentSource: '',
      currentId: '',
      optimizationEnabled: false,
      videoDoubanIdRef: { current: 0 },
    });

    renderHook(() => useSourceInitialization(params));

    // 首屏不必等待 /api/detail 返回即结束 loading 进入播放
    await waitFor(() => {
      expect(params.setLoading).toHaveBeenLastCalledWith(false);
    });
    expect(params.setDetail).toHaveBeenCalledWith(searchResultNoDouban);

    // 后台 /api/detail 返回后静默回填 douban_id 与详情
    await act(async () => {
      resolveDetail(hydratedDetail);
      await detailPromise;
    });

    await waitFor(() => {
      expect(params.setVideoDoubanId).toHaveBeenLastCalledWith(778899);
    });
    expect(params.setDetail).toHaveBeenLastCalledWith(
      expect.objectContaining({
        douban_id: 778899,
        desc: '补全后的详细简介',
      }),
    );
  });

  test('falls back to fsource/fid detail when title search returns empty and strips fallback query params', async () => {
    window.history.replaceState(
      {},
      '',
      '/play?title=%E7%9F%AD%E5%89%A7&year=2026&fsource=mtzy.me&fid=m1',
    );
    const fallbackDetail: SearchResult = {
      ...detail,
      source: 'mtzy.me',
      id: 'm1',
      title: '短剧',
      year: '2026',
    };

    mockedCachedGet.mockImplementation(async (url) => {
      if (url === '/api/search') {
        return mockCachedResult({ results: [] });
      }
      if (url === '/api/detail') {
        return fallbackDetail;
      }
      throw new Error(`unexpected url: ${url}`);
    });

    const params = createParams({
      currentSource: '',
      currentId: '',
      fallbackSource: 'mtzy.me',
      fallbackId: 'm1',
      videoTitle: '短剧',
      searchTitle: '',
      optimizationEnabled: false,
    });

    renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setLoading).toHaveBeenLastCalledWith(false);
    });
    expect(mockedCachedGet).toHaveBeenCalledWith('/api/detail', {
      source: 'mtzy.me',
      id: 'm1',
    });
    expect(params.setDetail).toHaveBeenCalledWith(fallbackDetail);
    expect(window.location.search).not.toContain('fsource=');
    expect(window.location.search).not.toContain('fid=');
    expect(window.location.search).toContain('source=mtzy.me');
  });

  test('resets episode index and prior year/doubanId when navigating to a new route', async () => {
    const secondDetail: SearchResult = {
      id: 'video-2',
      source: 'site-b',
      source_name: '站点 B',
      title: '第二部影片',
      year: '',
      poster: 'https://example.com/poster2.jpg',
      episodes: ['https://example.com/ep2-1.m3u8'],
      episodes_titles: ['第 1 集'],
      type_name: '电影',
      douban_id: 0,
    };

    mockedCachedGet.mockImplementation(async (url, q) => {
      if (url === '/api/detail' && q?.id === 'video-1') {
        return mockCachedResult(detail);
      }
      if (url === '/api/detail' && q?.id === 'video-2') {
        return mockCachedResult(secondDetail);
      }
      if (url === '/api/search') {
        return mockCachedResult({ results: [] });
      }
      throw new Error(`unexpected url: ${url}`);
    });

    const onRouteChangeReset = jest.fn();
    const initialParams = createParams({
      optimizationEnabled: false,
      routeYear: '2024',
      routeDoubanId: 123,
      onRouteChangeReset,
    });

    const { rerender } = renderHook(
      (props: UseSourceInitializationParams) => useSourceInitialization(props),
      { initialProps: initialParams },
    );

    await waitFor(() => {
      expect(initialParams.setDetail).toHaveBeenCalledWith(detail);
    });

    initialParams.currentEpisodeIndexRef.current = 3;
    initialParams.videoYearRef.current = '2024';
    initialParams.videoDoubanIdRef.current = 123;

    const nextParams = createParams({
      ...initialParams,
      currentSource: 'site-b',
      currentId: 'video-2',
      videoTitle: '第二部影片',
      searchTitle: '第二部影片',
      routeYear: '',
      routeDoubanId: null,
      onRouteChangeReset,
    });

    rerender(nextParams);

    await waitFor(() => {
      expect(nextParams.setDetail).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'video-2',
          source: 'site-b',
          year: '',
        }),
      );
    });

    expect(onRouteChangeReset).toHaveBeenCalledTimes(1);
    expect(nextParams.setCurrentEpisodeIndex).toHaveBeenCalledWith(0);
    expect(nextParams.setVideoYear).toHaveBeenLastCalledWith('');
    expect(nextParams.setVideoDoubanId).toHaveBeenLastCalledWith(0);
  });

  test('按标题交接时兼容大小写和空格差异，但不把已知年份错配给翻拍版', async () => {
    const { clearPlayHandoffForTests, consumePlayHandoff, seedPlayHandoff } =
      await import('@/lib/play-handoff.client');
    clearPlayHandoffForTests();
    seedPlayHandoff({ title: '影片 ABC', year: '2020', detail });
    expect(consumePlayHandoff({ title: '影片abc', year: '2020' })?.detail).toBe(
      detail,
    );
    expect(consumePlayHandoff({ title: '影片 ABC', year: '2026' })).toBeNull();
    expect(consumePlayHandoff({ title: '影片 ABC' })?.detail).toBe(detail);
    clearPlayHandoffForTests();
  });

  test('consumes play handoff cache on title navigation without firing /api/search or /api/detail', async () => {
    const { clearPlayHandoffForTests, seedPlayHandoff } =
      await import('@/lib/play-handoff.client');
    clearPlayHandoffForTests();
    const handoffSource: SearchResult = {
      ...detail,
      id: 'handoff-1',
      source: 'handoff-site',
      source_name: '交接源',
      title: '交接影片',
      year: '2026',
    };
    seedPlayHandoff({
      title: '交接影片',
      year: '2026',
      detail: handoffSource,
      sources: [handoffSource],
    });

    const params = createParams({
      currentSource: '',
      currentId: '',
      videoTitle: '交接影片',
      searchTitle: '交接影片',
      routeYear: '2026',
      videoTitleRef: { current: '交接影片' },
      videoYearRef: { current: '2026' },
      videoDoubanIdRef: { current: 123 },
    });

    renderHook(() => useSourceInitialization(params));

    await waitFor(() => {
      expect(params.setDetail).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'handoff-1',
          source: 'handoff-site',
        }),
      );
    });
    expect(mockedCachedGet).not.toHaveBeenCalled();
    clearPlayHandoffForTests();
  });
});
