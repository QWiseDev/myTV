import { render, screen } from '@testing-library/react';

import type { HomeErrorState, HomeSectionKey } from '@/lib/home-data-client';
import type { DoubanItem } from '@/lib/types';

import type { HeroContinueItem, HeroRecommendedItem } from './HeroCarousel';
import type { HomeContinueWatchingState } from './HomeTabContent';
import HomeTabContent, {
  buildHomeHeroRecommendedItems,
} from './HomeTabContent';

const mockHeroCarousel = jest.fn(
  (_props: {
    customItems?: Array<{ id: string; title: string }>;
    continueItems?: HeroContinueItem[];
    recommendedItems?: HeroRecommendedItem[];
    deferEnrich?: boolean;
  }) => <div data-testid='hero-carousel' />,
);
const mockVideoCard = jest.fn(({ title }: { title: string }) => (
  <div>{title}</div>
));
const mockBangumiSection = jest.fn(
  (_props: { loadError: boolean; onRetry: () => Promise<void> }) => (
    <div data-testid='新番放送'>新番放送</div>
  ),
);
const mockLazyVideoSection = jest.fn(
  ({
    data,
    loading,
    renderItem,
    title,
  }: {
    data: DoubanItem[];
    loading: boolean;
    loadError: boolean;
    onRetry: () => Promise<void>;
    renderItem: (item: DoubanItem, index: number) => React.ReactNode;
    title: string;
  }) => (
    <div data-testid={title}>
      {String(loading)}
      {data[0] ? renderItem(data[0], 0) : null}
    </div>
  ),
);

jest.mock('./HeroCarousel', () => ({
  __esModule: true,
  default: (props: {
    customItems?: Array<{ id: string; title: string }>;
    continueItems?: HeroContinueItem[];
    recommendedItems?: HeroRecommendedItem[];
    deferEnrich?: boolean;
  }) => mockHeroCarousel(props),
}));

jest.mock('./ContinueWatching', () => ({
  __esModule: true,
  default: () => <div>继续观看</div>,
}));

jest.mock('./VideoCard', () => ({
  __esModule: true,
  default: (props: { title: string }) => mockVideoCard(props),
}));

jest.mock('./BangumiSection', () => ({
  __esModule: true,
  default: (props: { loadError: boolean; onRetry: () => Promise<void> }) =>
    mockBangumiSection(props),
}));

jest.mock('./LazyVideoSection', () => ({
  __esModule: true,
  default: (props: Parameters<typeof mockLazyVideoSection>[0]) =>
    mockLazyVideoSection(props),
}));

const continueWatching: HomeContinueWatchingState = {
  playRecords: {},
  watchingUpdates: null,
  loading: false,
  loadingMore: false,
  hasMore: false,
  loadError: null,
  onDeleteRecord: jest.fn(),
  onClearAll: jest.fn(),
  onLoadMore: jest.fn().mockResolvedValue(undefined),
  onRetry: jest.fn().mockResolvedValue(undefined),
};
const noErrors: HomeErrorState = {
  critical: false,
  tertiary: false,
  tv: false,
  variety: false,
};
const retrySection = jest.fn<Promise<void>, [HomeSectionKey]>(() =>
  Promise.resolve(),
);

describe('HomeTabContent', () => {
  beforeEach(() => {
    mockHeroCarousel.mockClear();
    mockBangumiSection.mockClear();
    mockLazyVideoSection.mockClear();
    mockVideoCard.mockClear();
    retrySection.mockClear();
  });

  it('passes independent loading state to TV and variety sections synchronously', () => {
    render(
      <HomeTabContent
        continueWatching={continueWatching}
        errors={noErrors}
        homeData={{
          hotMovies: [],
          hotTvShows: [],
          hotVarietyShows: [],
          bangumiCalendarData: [],
        }}
        loading={{
          criticalLoading: false,
          tertiaryLoading: false,
          tvLoading: false,
          varietyLoading: true,
        }}
        retrySection={retrySection}
      />,
    );

    expect(screen.getByText('继续观看')).toBeTruthy();
    expect(screen.getByTestId('热门剧集').textContent).toBe('false');
    expect(screen.getByTestId('热门综艺').textContent).toBe('true');
  });

  it('excludes finished movies from HeroCarousel continue slides while keeping unfinished series', () => {
    render(
      <HomeTabContent
        continueWatching={{
          ...continueWatching,
          playRecords: {
            'src+done': {
              title: '已看完电影',
              source_name: '源A',
              cover: 'https://img/done.jpg',
              year: '2026',
              index: 1,
              total_episodes: 1,
              play_time: 5950,
              total_time: 6000,
              save_time: 200,
              search_title: '已看完电影',
            },
            'src+active': {
              title: '未看完剧集',
              source_name: '源A',
              cover: 'https://img/active.jpg',
              year: '2026',
              index: 3,
              total_episodes: 12,
              play_time: 600,
              total_time: 2400,
              save_time: 100,
              search_title: '未看完剧集',
            },
          },
        }}
        errors={noErrors}
        homeData={{
          hotMovies: [],
          hotTvShows: [],
          hotVarietyShows: [],
          bangumiCalendarData: [],
        }}
        loading={{
          criticalLoading: false,
          tertiaryLoading: false,
          tvLoading: false,
          varietyLoading: false,
        }}
        retrySection={retrySection}
      />,
    );

    const heroProps = mockHeroCarousel.mock.calls.at(-1)?.[0];
    expect(heroProps?.continueItems).toHaveLength(1);
    expect(heroProps?.continueItems?.[0].title).toBe('未看完剧集');
  });

  it('waits for playback records before prioritizing popular movie posters', () => {
    const movie: DoubanItem = {
      id: '1',
      poster: 'https://example.com/movie.jpg',
      rate: '8.0',
      title: '热门电影 1',
      year: '2026',
    };
    const loadingContinueWatching = {
      ...continueWatching,
      loading: true,
    };
    const homeData = {
      hotMovies: [movie],
      hotTvShows: [],
      hotVarietyShows: [],
      bangumiCalendarData: [],
    };
    const loading = {
      criticalLoading: false,
      tertiaryLoading: false,
      tvLoading: false,
      varietyLoading: false,
    };
    const { rerender } = render(
      <HomeTabContent
        continueWatching={loadingContinueWatching}
        errors={noErrors}
        homeData={homeData}
        loading={loading}
        retrySection={retrySection}
      />,
    );

    expect(mockVideoCard.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ priority: false, title: '热门电影 1' }),
    );

    rerender(
      <HomeTabContent
        continueWatching={continueWatching}
        errors={noErrors}
        homeData={homeData}
        loading={loading}
        retrySection={retrySection}
      />,
    );

    expect(mockVideoCard.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ priority: true, title: '热门电影 1' }),
    );
  });

  it('maps section errors and retry actions to their data sources', async () => {
    render(
      <HomeTabContent
        continueWatching={continueWatching}
        errors={{
          critical: true,
          tertiary: true,
          tv: false,
          variety: true,
        }}
        homeData={{
          hotMovies: [],
          hotTvShows: [],
          hotVarietyShows: [],
          bangumiCalendarData: [],
        }}
        loading={{
          criticalLoading: false,
          tertiaryLoading: false,
          tvLoading: false,
          varietyLoading: false,
        }}
        retrySection={retrySection}
      />,
    );

    const sectionProps = Object.fromEntries(
      mockLazyVideoSection.mock.calls.map(([props]) => [props.title, props]),
    );
    const bangumiCall = mockBangumiSection.mock.calls[0];
    if (!bangumiCall) {
      throw new Error('新番放送区块未渲染');
    }
    const [bangumiProps] = bangumiCall;

    expect(sectionProps['热门电影'].loadError).toBe(true);
    expect(sectionProps['热门剧集'].loadError).toBe(false);
    expect(sectionProps['热门综艺'].loadError).toBe(true);
    expect(bangumiProps.loadError).toBe(true);

    await sectionProps['热门电影'].onRetry();
    await sectionProps['热门剧集'].onRetry();
    await sectionProps['热门综艺'].onRetry();
    await bangumiProps.onRetry();

    expect(retrySection.mock.calls).toEqual([
      ['critical'],
      ['tv'],
      ['variety'],
      ['tertiary'],
    ]);
  });

  it('builds banner recommendations favoring TV and variety shows with at most 2 hottest movies', () => {
    const makeItems = (prefix: string, count: number): DoubanItem[] =>
      Array.from({ length: count }).map((_, i) => ({
        id: `${prefix}-${i + 1}`,
        title: `${prefix}${i + 1}`,
        poster: `https://img/${prefix}${i + 1}.jpg`,
        rate: '8.5',
        year: '2026',
      }));

    const recommended = buildHomeHeroRecommendedItems({
      hotTvShows: makeItems('剧集', 6),
      hotVarietyShows: makeItems('综艺', 6),
      hotMovies: makeItems('电影', 6),
    });

    expect(recommended.map((item) => item.title)).toEqual([
      '剧集1',
      '综艺1',
      '剧集2',
      '电影1',
      '综艺2',
      '剧集3',
      '综艺3',
      '电影2',
    ]);
    expect(recommended.map((item) => item.badgeLabel)).toEqual([
      '剧集',
      '综艺',
      '剧集',
      '电影',
      '综艺',
      '剧集',
      '综艺',
      '电影',
    ]);
    // 当仅有 4 个补位槽（4 条继续观看占前 4 位）时，交错取前 4 个为 2 剧集 + 1 综艺 + 1 电影
    expect(recommended.slice(0, 4).map((item) => item.badgeLabel)).toEqual([
      '剧集',
      '综艺',
      '剧集',
      '电影',
    ]);
  });

  it('defers HeroCarousel enrichment while continue/TV/variety are loading and caps initial movie fallback to 2', () => {
    const movies: DoubanItem[] = Array.from({ length: 6 }).map((_, i) => ({
      id: `${i + 1}`,
      title: `热门电影${i + 1}`,
      poster: `https://img/m${i + 1}.jpg`,
      rate: '8.2',
      year: '2026',
    }));

    const { rerender } = render(
      <HomeTabContent
        continueWatching={{ ...continueWatching, loading: false }}
        errors={noErrors}
        homeData={{
          hotMovies: movies,
          hotTvShows: [],
          hotVarietyShows: [],
          bangumiCalendarData: [],
        }}
        loading={{
          criticalLoading: false,
          tertiaryLoading: false,
          tvLoading: true,
          varietyLoading: true,
        }}
        retrySection={retrySection}
      />,
    );

    const loadingProps = mockHeroCarousel.mock.calls.at(-1)?.[0];
    expect(loadingProps?.deferEnrich).toBe(true);
    expect(loadingProps?.recommendedItems?.map((i) => i.title)).toEqual([
      '热门电影1',
      '热门电影2',
    ]);

    // 剧集与综艺均加载失败/为空时，才允许其余热门电影补足 8 帧，且放开 deferEnrich
    rerender(
      <HomeTabContent
        continueWatching={{ ...continueWatching, loading: false }}
        errors={noErrors}
        homeData={{
          hotMovies: movies,
          hotTvShows: [],
          hotVarietyShows: [],
          bangumiCalendarData: [],
        }}
        loading={{
          criticalLoading: false,
          tertiaryLoading: false,
          tvLoading: false,
          varietyLoading: false,
        }}
        retrySection={retrySection}
      />,
    );

    const settledProps = mockHeroCarousel.mock.calls.at(-1)?.[0];
    expect(settledProps?.deferEnrich).toBe(false);
    expect(settledProps?.recommendedItems).toHaveLength(6);
  });

  it('passes customBanners to HeroCarousel and excludes their titles from auto recommendations', () => {
    render(
      <HomeTabContent
        continueWatching={continueWatching}
        customBanners={[
          { id: 'b1', title: '剧集1', badgeLabel: '站长推荐' },
          { id: 'b2', title: '独家定制大片' },
        ]}
        errors={noErrors}
        homeData={{
          hotMovies: [],
          hotTvShows: [
            {
              id: 'tv-1',
              title: '剧集1',
              poster: 'https://img/tv1.jpg',
              rate: '8.5',
              year: '2026',
            },
            {
              id: 'tv-2',
              title: '剧集2',
              poster: 'https://img/tv2.jpg',
              rate: '8.1',
              year: '2026',
            },
          ],
          hotVarietyShows: [],
          bangumiCalendarData: [],
        }}
        loading={{
          criticalLoading: false,
          tertiaryLoading: false,
          tvLoading: false,
          varietyLoading: false,
        }}
        retrySection={retrySection}
      />,
    );

    const heroProps = mockHeroCarousel.mock.calls.at(-1)?.[0];
    expect(heroProps?.customItems?.map((i) => i.title)).toEqual([
      '剧集1',
      '独家定制大片',
    ]);
    // 剧集1 已在自定义 Banner 中，自动推荐位自动跳过它
    expect(heroProps?.recommendedItems?.map((i) => i.title)).toEqual(['剧集2']);
  });
});
