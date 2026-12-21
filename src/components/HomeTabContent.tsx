'use client';

import { Film, Sparkles, Tv } from 'lucide-react';
import { useMemo } from 'react';

import type { HeroBannerItem } from '@/lib/admin.types';
import {
  HOME_RENDER_LIMITS,
  HOME_VIDEO_CARD_SIZES,
} from '@/lib/constants/home';
import { buildHeroContinueItems } from '@/lib/continue-watching-display';
import type {
  HomeErrorState,
  HomeLoadingState,
  HomeSectionKey,
} from '@/lib/home-data-client';
import type { HomeData } from '@/lib/home-data-types';
import type { DoubanItem, PlayRecord } from '@/lib/types';
import { buildPlayUrl } from '@/lib/video-card-utils';
import type { WatchingUpdatesCache } from '@/lib/watching-updates';
import type { PlayRecordsLoadError } from '@/hooks/useContinueWatchingData';

import BangumiSection from './BangumiSection';
import ContinueWatching from './ContinueWatching';
import HeroCarousel, {
  type HeroContinueItem,
  type HeroRecommendedItem,
} from './HeroCarousel';
import LazyVideoSection from './LazyVideoSection';
import VideoCard from './VideoCard';

/** 继续观看区块所需的播放态与操作 */
export interface HomeContinueWatchingState {
  playRecords: Record<string, PlayRecord>;
  watchingUpdates: WatchingUpdatesCache | null;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  loadError: PlayRecordsLoadError;
  onDeleteRecord: (key: string) => void;
  onClearAll: () => void;
  onLoadMore: () => Promise<void>;
  onRetry: () => Promise<void>;
}

interface HomeTabContentProps {
  continueWatching: HomeContinueWatchingState;
  customBanners?: HeroBannerItem[];
  errors: HomeErrorState;
  homeData: HomeData;
  loading: HomeLoadingState;
  retrySection: (section: HomeSectionKey) => Promise<void>;
}

function renderDoubanCard(
  item: DoubanItem,
  options?: {
    type?: string;
    priority?: boolean;
  },
) {
  return (
    <VideoCard
      from='douban'
      title={item.title}
      poster={item.poster}
      douban_id={Number(item.id)}
      rate={item.rate}
      year={item.year}
      type={options?.type}
      priority={options?.priority}
      sizes={HOME_VIDEO_CARD_SIZES}
    />
  );
}

type HomeHeroBucket = 'tv' | 'variety' | 'movie';

const HOME_HERO_LIMIT = 8;
/** 登录态 Banner 推荐位交错配比：3 剧集 + 3 综艺 + 2 电影（有继续观看占前 4 位时，补位为 2 剧集 + 1 综艺 + 1 电影） */
const HOME_HERO_PATTERN: readonly HomeHeroBucket[] = [
  'tv',
  'variety',
  'tv',
  'movie',
  'variety',
  'tv',
  'variety',
  'movie',
];

function toDoubanHeroRecommendedItem(
  item: DoubanItem,
  bucket: HomeHeroBucket,
): HeroRecommendedItem {
  const doubanId = Number(item.id);
  const badgeLabel =
    bucket === 'tv' ? '剧集' : bucket === 'variety' ? '综艺' : '电影';
  return {
    key: `douban:${bucket}:${item.id}`,
    title: item.title,
    poster: item.poster,
    rate: item.rate || undefined,
    year: item.year || undefined,
    badgeLabel,
    doubanId: Number.isFinite(doubanId) && doubanId > 0 ? doubanId : undefined,
    href: buildPlayUrl({
      from: 'douban',
      title: item.title,
      year: item.year,
      doubanId:
        Number.isFinite(doubanId) && doubanId > 0 ? doubanId : undefined,
      searchType: bucket === 'movie' ? 'movie' : undefined,
    }),
  };
}

/**
 * 构建登录态首页 Banner 推荐位：
 * - 以热门剧集 + 热门综艺为主力，热门电影仅放 1~2 部最热（无继续观看最多 2 部，有 4 条继续观看时为 1 部）；
 * - 剧集/综艺仍在加载中时，暂只先放最多 2 部最热电影兜底展示，避免先渲染 8 部电影再被整体替换；
 * - 仅当剧集与综艺加载完成且总槽位仍不足时，先用多余剧集/综艺补齐，最后才由电影兜底。
 */
export function buildHomeHeroRecommendedItems({
  hotTvShows,
  hotVarietyShows,
  hotMovies,
  excludeTitles,
  allowMovieBackfill = true,
  limit = HOME_HERO_LIMIT,
}: {
  hotTvShows: DoubanItem[];
  hotVarietyShows: DoubanItem[];
  hotMovies: DoubanItem[];
  excludeTitles?: ReadonlySet<string>;
  allowMovieBackfill?: boolean;
  limit?: number;
}): HeroRecommendedItem[] {
  const pools: Record<HomeHeroBucket, DoubanItem[]> = {
    tv: hotTvShows,
    variety: hotVarietyShows,
    movie: hotMovies,
  };
  const cursors: Record<HomeHeroBucket, number> = {
    tv: 0,
    variety: 0,
    movie: 0,
  };
  const seenTitles = new Set<string>(excludeTitles);
  const picked: HeroRecommendedItem[] = [];

  const takeNextFrom = (bucket: HomeHeroBucket): boolean => {
    const list = pools[bucket];
    while (cursors[bucket] < list.length) {
      const item = list[cursors[bucket]];
      cursors[bucket] += 1;
      const title = item.title?.trim();
      if (!title || !item.poster || seenTitles.has(title)) continue;
      seenTitles.add(title);
      picked.push(toDoubanHeroRecommendedItem(item, bucket));
      return true;
    }
    return false;
  };

  for (const bucket of HOME_HERO_PATTERN) {
    if (picked.length >= limit) break;
    takeNextFrom(bucket);
  }

  const backfillOrder: HomeHeroBucket[] = allowMovieBackfill
    ? ['tv', 'variety', 'movie']
    : ['tv', 'variety'];
  for (const bucket of backfillOrder) {
    while (picked.length < limit) {
      if (!takeNextFrom(bucket)) break;
    }
    if (picked.length >= limit) break;
  }

  return picked;
}

/**
 * 首页内容区块组件 - 静态引入首屏 ContinueWatching，消除动态 chunk 瀑布与空态骨架坍缩
 */
export default function HomeTabContent({
  continueWatching,
  customBanners,
  errors,
  homeData,
  loading,
  retrySection,
}: HomeTabContentProps) {
  const hasContinueWatching =
    Object.keys(continueWatching.playRecords).length > 0;
  const { hotMovies, hotTvShows, hotVarietyShows, bangumiCalendarData } =
    homeData;
  const { criticalLoading, tertiaryLoading, tvLoading, varietyLoading } =
    loading;

  // 爱奇艺式首屏轮播：统一过滤已看完记录并融合最新追更集数
  const heroContinueItems = useMemo<HeroContinueItem[]>(
    () =>
      buildHeroContinueItems(
        continueWatching.playRecords,
        continueWatching.watchingUpdates,
        HOME_RENDER_LIMITS.HERO_CONTINUE,
      ),
    [continueWatching.playRecords, continueWatching.watchingUpdates],
  );

  // 推荐补位：剧集 + 综艺为主，热门电影仅保留 1~2 部最热（排除自定义 Banner 与继续观看中的重复片名）
  const heroRecommendedItems = useMemo<HeroRecommendedItem[]>(() => {
    const excludeTitles = new Set<string>([
      ...(customBanners ?? []).map((item) => item.title.trim()).filter(Boolean),
      ...heroContinueItems.map((item) => item.title.trim()).filter(Boolean),
    ]);
    return buildHomeHeroRecommendedItems({
      hotTvShows,
      hotVarietyShows,
      hotMovies,
      excludeTitles,
      allowMovieBackfill: !tvLoading && !varietyLoading,
    });
  }, [
    customBanners,
    heroContinueItems,
    hotTvShows,
    hotVarietyShows,
    hotMovies,
    tvLoading,
    varietyLoading,
  ]);

  const hasCustomBanners = Boolean(customBanners?.length);
  const customFillsAllSlots = (customBanners?.length ?? 0) >= HOME_HERO_LIMIT;

  return (
    <>
      {/* 爱奇艺式首屏大轮播 */}
      <HeroCarousel
        customItems={customBanners}
        continueItems={heroContinueItems}
        recommendedItems={heroRecommendedItems}
        loading={
          !hasCustomBanners &&
          (criticalLoading ||
            continueWatching.loading ||
            (heroRecommendedItems.length === 0 &&
              (tvLoading || varietyLoading)))
        }
        deferEnrich={
          !customFillsAllSlots &&
          (continueWatching.loading || tvLoading || varietyLoading)
        }
      />

      {/* 继续观看（首屏同步直出，无二次 chunk 阻塞） */}
      <ContinueWatching
        playRecords={continueWatching.playRecords}
        watchingUpdates={continueWatching.watchingUpdates}
        loading={continueWatching.loading}
        loadingMore={continueWatching.loadingMore}
        hasMore={continueWatching.hasMore}
        loadError={continueWatching.loadError}
        onDeleteRecord={continueWatching.onDeleteRecord}
        onClearAll={continueWatching.onClearAll}
        onLoadMore={continueWatching.onLoadMore}
        onRetry={continueWatching.onRetry}
      />

      {/* 热门电影：首屏关键路径 */}
      <LazyVideoSection
        title='热门电影'
        icon={Film}
        linkHref='/douban?type=movie'
        data={hotMovies}
        loading={criticalLoading}
        loadError={errors.critical}
        onRetry={() => retrySection('critical')}
        renderItem={(movie, index) =>
          renderDoubanCard(movie, {
            type: 'movie',
            priority:
              !continueWatching.loading && !hasContinueWatching && index < 3,
          })
        }
      />

      {/* 热门剧集 */}
      <LazyVideoSection
        title='热门剧集'
        icon={Tv}
        linkHref='/douban?type=tv'
        data={hotTvShows}
        loading={tvLoading}
        loadError={errors.tv}
        onRetry={() => retrySection('tv')}
        enableAnimation={false}
        renderItem={(show) => renderDoubanCard(show)}
      />

      {/* 每日新番放送 */}
      <BangumiSection
        bangumiCalendarData={bangumiCalendarData}
        loading={tertiaryLoading}
        loadError={errors.tertiary}
        onRetry={() => retrySection('tertiary')}
      />

      {/* 热门综艺 */}
      <LazyVideoSection
        title='热门综艺'
        icon={Sparkles}
        linkHref='/douban?type=show'
        data={hotVarietyShows}
        loading={varietyLoading}
        loadError={errors.variety}
        onRetry={() => retrySection('variety')}
        enableAnimation={false}
        renderItem={(show) => renderDoubanCard(show)}
      />
    </>
  );
}
