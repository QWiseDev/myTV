import type { MouseEvent } from 'react';

import type { HeroBannerItem } from '@/lib/admin.types';
import { analytics } from '@/lib/analytics';
import { isExternalBannerHref, isSafeBannerHref } from '@/lib/hero-banner';
import { prefetchPlayTarget } from '@/lib/play-prefetch.client';
import type { TMDBHeroInfo } from '@/lib/tmdb.client';
import type { DoubanItem } from '@/lib/types';
import { buildPlayUrl } from '@/lib/video-card-utils';

/** 管理员自定义优先 Banner（按后台顺序排在最前） */
export type HeroCustomItem = Omit<HeroBannerItem, 'disabled'>;

const FALLBACK_BANNER_POSTER = '/poster-fallback.webp';

/** 继续追轮播帧所需的最小信息（由 HomeTabContent 从播放记录派生） */
export interface HeroContinueItem {
  key: string;
  title: string;
  poster: string;
  year?: string;
  /** 豆瓣条目 ID：用于拉取预告片视频层，无值维持静态横图 */
  doubanId?: number;
  /** 如「看到第 3 集」 */
  episodeLabel?: string;
  href: string;
}

/** 通用推荐轮播帧（如访客首页多源聚合精选，点击可走自定义选源播放） */
export interface HeroRecommendedItem {
  key: string;
  title: string;
  poster: string;
  year?: string;
  badgeLabel?: string;
  rate?: string;
  doubanId?: number;
  /** 服务端预热确认的清晰 16:9 横图（直出免二次请求） */
  backdrop?: string;
  overview?: string;
  genres?: string[];
  cast?: string[];
  href: string;
  onSelect?: () => void;
}

export interface HeroSlide {
  key: string;
  kind: 'custom' | 'continue' | 'douban' | 'recommended';
  title: string;
  poster: string;
  rate?: string;
  year?: string;
  badgeLabel?: string;
  doubanId?: number;
  episodeLabel?: string;
  backdrop?: string;
  overview?: string;
  genres?: string[];
  cast?: string[];
  href: string;
  onSelect?: () => void;
}

export interface HeroCarouselProps {
  /** 管理员自定义优先 Banner（按配置顺序排在最前，其余帧位走原有规则补齐） */
  customItems?: HeroCustomItem[];
  /** 继续追记录（最近优先），依次作为前几帧 */
  continueItems?: HeroContinueItem[];
  /** 热门电影，补足剩余帧位（整轮最多 8 帧） */
  movies?: DoubanItem[];
  /** 通用推荐帧（优先于 movies 补足剩余帧位，供访客首页多源聚合使用） */
  recommendedItems?: HeroRecommendedItem[];
  loading?: boolean;
  /** 继续观看尚未返回时暂缓请求 TMDB 横图，避免继续追插队后重复请求 */
  deferEnrich?: boolean;
  /** 是否启用豆瓣预告片视频层（默认开启；访客首页可关闭以节省代理带宽） */
  enableTrailer?: boolean;
}

/** 轮播总帧数上限：继续追帧在前，推荐/热门电影补足剩余帧位 */
export const HERO_SLIDE_TOTAL = 8;

export function buildHeroSlides(
  continueItems: HeroContinueItem[] | undefined,
  movies: DoubanItem[] | undefined,
  recommendedItems: HeroRecommendedItem[] | undefined,
  customItems?: HeroCustomItem[] | undefined,
): HeroSlide[] {
  const slides: HeroSlide[] = [];
  const seenTitles = new Set<string>();

  for (const item of customItems || []) {
    const title = item.title?.trim();
    if (!title || seenTitles.has(title)) continue;
    seenTitles.add(title);
    const backdrop = item.backdrop?.trim() || undefined;
    const poster = item.poster?.trim() || backdrop || FALLBACK_BANNER_POSTER;
    const rawHref = item.href?.trim();
    const safeHref = rawHref && isSafeBannerHref(rawHref) ? rawHref : undefined;
    const doubanId =
      typeof item.doubanId === 'number' && item.doubanId > 0
        ? item.doubanId
        : undefined;
    slides.push({
      key: `custom:${item.id}`,
      kind: 'custom',
      title,
      poster,
      backdrop,
      rate: item.rate?.trim() || undefined,
      year: item.year?.trim() || undefined,
      badgeLabel: item.badgeLabel?.trim() || '精选推荐',
      doubanId,
      overview: item.overview?.trim() || undefined,
      href:
        safeHref ||
        buildPlayUrl({
          from: 'douban',
          title,
          year: item.year?.trim() || undefined,
          doubanId,
        }),
    });
    if (slides.length >= HERO_SLIDE_TOTAL) return slides;
  }

  for (const item of continueItems || []) {
    if (!item.title || !item.poster) continue;
    const title = item.title.trim();
    if (!title || seenTitles.has(title)) continue;
    seenTitles.add(title);
    slides.push({
      key: `continue:${item.key}`,
      kind: 'continue',
      title: item.title,
      poster: item.poster,
      year: item.year,
      doubanId: item.doubanId,
      episodeLabel: item.episodeLabel,
      href: item.href,
    });
    if (slides.length >= HERO_SLIDE_TOTAL) return slides;
  }

  for (const item of recommendedItems || []) {
    if (!item.title || !item.poster) continue;
    const title = item.title.trim();
    if (!title || seenTitles.has(title)) continue;
    seenTitles.add(title);
    slides.push({
      key: `recommended:${item.key}`,
      kind: 'recommended',
      title: item.title,
      poster: item.poster,
      rate: item.rate || undefined,
      year: item.year || undefined,
      badgeLabel: item.badgeLabel,
      doubanId: item.doubanId,
      backdrop: item.backdrop,
      overview: item.overview,
      genres: item.genres,
      cast: item.cast,
      href: item.href,
      onSelect: item.onSelect,
    });
    if (slides.length >= HERO_SLIDE_TOTAL) return slides;
  }

  for (const movie of movies || []) {
    if (!movie.title || !movie.poster) continue;
    const title = movie.title.trim();
    if (!title || seenTitles.has(title)) continue;
    seenTitles.add(title);
    slides.push({
      key: `douban:${movie.id}`,
      kind: 'douban',
      title: movie.title,
      poster: movie.poster,
      rate: movie.rate || undefined,
      year: movie.year || undefined,
      doubanId: Number(movie.id),
      href: buildPlayUrl({
        from: 'douban',
        title: movie.title,
        year: movie.year,
        doubanId: Number(movie.id),
        searchType: 'movie',
      }),
    });
    if (slides.length >= HERO_SLIDE_TOTAL) break;
  }

  return slides;
}

/**
 * 帧位优先级：
 * 1. 管理员自定义 Banner 始终排在最前，严格保持后台配置顺序；
 * 2. 「继续观看」排在自定义帧之后、推荐帧之前（组内有预告片视频层的优先）；
 * 3. 推荐补齐帧中：有预告片视频层的优先，其次有清晰横图的帧，最后无横图兜底帧。
 */
export function orderHeroSlides(
  slides: HeroSlide[],
  trailerByDoubanId: Record<number, string | null>,
  infoByTitle: Record<string, TMDBHeroInfo>,
  enableTrailer: boolean,
): HeroSlide[] {
  const customSlides: HeroSlide[] = [];
  const continueWithVideo: HeroSlide[] = [];
  const continueRest: HeroSlide[] = [];
  const recWithVideo: HeroSlide[] = [];
  const recWithBackdrop: HeroSlide[] = [];
  const recWithoutBackdrop: HeroSlide[] = [];

  for (const slide of slides) {
    if (slide.kind === 'custom') {
      customSlides.push(slide);
      continue;
    }
    const hasTrailer = Boolean(
      enableTrailer && slide.doubanId && trailerByDoubanId[slide.doubanId],
    );
    if (slide.kind === 'continue') {
      if (hasTrailer) {
        continueWithVideo.push(slide);
      } else {
        continueRest.push(slide);
      }
    } else if (hasTrailer) {
      recWithVideo.push(slide);
    } else {
      const hasBackdrop = Boolean(
        slide.backdrop || infoByTitle[slide.title.trim()]?.backdrop,
      );
      if (hasBackdrop) {
        recWithBackdrop.push(slide);
      } else {
        recWithoutBackdrop.push(slide);
      }
    }
  }
  return [
    ...customSlides,
    ...continueWithVideo,
    ...continueRest,
    ...recWithVideo,
    ...recWithBackdrop,
    ...recWithoutBackdrop,
  ];
}

/**
 * Banner 主体与缩略图条共享的点击导航与漏斗埋点处理。
 */
export function handleHeroSlideClick(
  event: MouseEvent<HTMLAnchorElement>,
  slide: HeroSlide,
  index: number,
  source: 'banner' | 'thumb',
): void {
  analytics.trackFeatureUsage('banner_play_click', true, {
    slide_index: index,
    slide_kind: slide.kind,
    source,
  });

  if (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  ) {
    if (slide.onSelect) {
      event.preventDefault();
      slide.onSelect();
    } else if (!isExternalBannerHref(slide.href)) {
      prefetchPlayTarget(slide.href);
    }
  }
}
