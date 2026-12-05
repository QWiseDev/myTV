'use client';

import { Volume2, VolumeX } from 'lucide-react';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import Image from 'next/image';
import Link from 'next/link';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { analytics } from '@/lib/analytics';
import {
  fetchDoubanTrailer,
  peekCachedDoubanTrailer,
} from '@/lib/douban-trailer.client';
import { prefetchPlayTarget } from '@/lib/play-prefetch.client';
import type { TMDBHeroInfo } from '@/lib/tmdb.client';
import {
  fetchTMDBHeroInfoBatch,
  peekCachedTMDBHeroInfo,
} from '@/lib/tmdb-hero.client';
import type { DoubanItem } from '@/lib/types';
import { processImageUrl } from '@/lib/utils';
import {
  buildPlayUrl,
  shouldUseUnoptimizedImage,
} from '@/lib/video-card-utils';
import { triggerPlayRoutePrefetch } from '@/hooks/usePrefetchPlayRoute';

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

interface HeroSlide {
  key: string;
  kind: 'continue' | 'douban' | 'recommended';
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

const AUTO_ADVANCE_INTERVAL_MS = 5000;
/** 轮播总帧数上限：继续追帧在前，推荐/热门电影补足剩余帧位 */
const HERO_SLIDE_TOTAL = 8;

interface HeroCarouselProps {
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

function buildSlides(
  continueItems: HeroContinueItem[] | undefined,
  movies: DoubanItem[] | undefined,
  recommendedItems: HeroRecommendedItem[] | undefined,
): HeroSlide[] {
  const slides: HeroSlide[] = [];
  const seenTitles = new Set<string>();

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
    // 与继续追帧或其他电影重名的直接跳过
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
      // 复用统一的播放链接构造，与下方热门电影卡片保持一致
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
 * 首页爱奇艺式首屏大轮播：模糊海报垫底 + 左文案右海报卡。
 * 移动端隐藏右侧海报卡，保留单屏轮播与指示条。
 */
export default function HeroCarousel({
  continueItems,
  movies,
  recommendedItems,
  loading = false,
  deferEnrich = false,
  enableTrailer = true,
}: HeroCarouselProps) {
  const appRouter = useContext(AppRouterContext);
  const slides = useMemo(
    () => buildSlides(continueItems, movies, recommendedItems),
    [continueItems, movies, recommendedItems],
  );
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const paused = hovered || focusWithin;
  const [infoByTitle, setInfoByTitle] = useState<Record<string, TMDBHeroInfo>>(
    {},
  );
  const fetchedTitlesRef = useRef(new Set<string>());

  // 预告片视频层：按 doubanId 记忆代理播放路径（null = 确认无预告片，维持静态图）
  const [trailerByDoubanId, setTrailerByDoubanId] = useState<
    Record<number, string | null>
  >({});
  const [isVideoReady, setIsVideoReady] = useState<Record<string, boolean>>({});
  // 视频实际时长（秒）：进度条长度与视频对齐，播完即切下一帧
  const [videoDurationByKey, setVideoDurationByKey] = useState<
    Record<string, number>
  >({});
  const [videoMuted, setVideoMuted] = useState(true);
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  // 移动端横滑切帧的起始触点
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  // 减少动态效果时不拉取、不渲染视频层
  const [reducedMotion] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  // 帧位优先级：
  // 1. 「继续观看」始终排在推荐帧前（组内有预告片视频层的优先）；
  // 2. 推荐补齐帧中：有预告片视频层的优先，其次有清晰横图的帧，最后无横图兜底帧。
  const orderedSlides = useMemo(() => {
    const continueWithVideo: HeroSlide[] = [];
    const continueRest: HeroSlide[] = [];
    const recWithVideo: HeroSlide[] = [];
    const recWithBackdrop: HeroSlide[] = [];
    const recWithoutBackdrop: HeroSlide[] = [];

    for (const slide of slides) {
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
      ...continueWithVideo,
      ...continueRest,
      ...recWithVideo,
      ...recWithBackdrop,
      ...recWithoutBackdrop,
    ];
  }, [slides, trailerByDoubanId, infoByTitle, enableTrailer]);

  // 激活态按 key 记忆：预告片或横图信息到达触发重排时，正在看的帧不跳变
  const safeActiveIndex = Math.max(
    0,
    orderedSlides.findIndex((slide) => slide.key === activeKey),
  );

  // 切帧统一入口：清掉目标帧的视频就绪态，确保 remount 后走
  // 「5s 定时兜底 → canplay 后视频接管 → ended 切帧」的完整生命周期
  const activateSlide = useCallback((key: string) => {
    setIsVideoReady((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
    setActiveKey(key);
  }, []);

  useEffect(() => {
    if (paused || orderedSlides.length <= 1) return;
    // 用户偏好减少动态效果时不自动轮播，仍可手动切换
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    // 视频就绪的帧交给 <video onEnded> 切帧（时长=视频实际长度），定时器只兜底静态帧
    const activeSlideKey = orderedSlides[safeActiveIndex]?.key;
    if (activeSlideKey && isVideoReady[activeSlideKey]) return;
    const timer = setInterval(() => {
      // 标签页在后台时不推进，避免回来时帧已跳走并白白加载图片
      if (document.hidden) return;
      activateSlide(
        orderedSlides[(safeActiveIndex + 1) % orderedSlides.length].key,
      );
    }, AUTO_ADVANCE_INTERVAL_MS);
    return () => clearInterval(timer);
    // activateSlide 为 useCallback([]) 稳定引用，加入 deps 仅为满足 exhaustive-deps
  }, [orderedSlides, paused, safeActiveIndex, isVideoReady, activateSlide]);

  // 异步拉取横图与简介（TMDB + 豆瓣剧照兜底），已带服务端预热 backdrop 的帧跳过请求
  const backdropLookupSignature = useMemo(() => {
    const seen = new Set<string>();
    const entries: string[] = [];
    for (const slide of slides) {
      if (slide.backdrop) continue;
      const title = slide.title.trim();
      if (!title || seen.has(title) || fetchedTitlesRef.current.has(title)) {
        continue;
      }
      seen.add(title);
      entries.push(
        `${title}\t${slide.year?.trim() || ''}\t${slide.doubanId || ''}`,
      );
    }
    return entries.join('\n');
  }, [slides]);

  useEffect(() => {
    if (typeof fetch === 'undefined' || deferEnrich) return;
    if (!backdropLookupSignature) return;

    const lookupItems = backdropLookupSignature.split('\n').map((line) => {
      const [title, year, rawDoubanId] = line.split('\t');
      return {
        title,
        year,
        doubanId: rawDoubanId ? Number(rawDoubanId) : undefined,
      };
    });

    const cachedHits: Record<string, TMDBHeroInfo> = {};
    const uncachedItems: Array<{
      title: string;
      year?: string;
      doubanId?: number;
    }> = [];
    for (const item of lookupItems) {
      const cached = peekCachedTMDBHeroInfo(item.title, item.year);
      if (cached !== undefined) {
        fetchedTitlesRef.current.add(item.title);
        if (cached) {
          cachedHits[item.title] = cached;
        }
      } else {
        uncachedItems.push(item);
      }
    }

    if (Object.keys(cachedHits).length > 0) {
      setInfoByTitle((prev) => ({ ...prev, ...cachedHits }));
    }
    if (uncachedItems.length === 0) return;

    const controller = new AbortController();
    fetchTMDBHeroInfoBatch(uncachedItems, controller.signal)
      .then((infoMap) => {
        if (controller.signal.aborted) return;
        for (const item of uncachedItems) {
          if (peekCachedTMDBHeroInfo(item.title, item.year) !== undefined) {
            fetchedTitlesRef.current.add(item.title);
          }
        }
        if (Object.keys(infoMap).length > 0) {
          setInfoByTitle((prev) => ({ ...prev, ...infoMap }));
        }
      })
      .catch(() => {
        // 横图增强失败：保持模糊海报 + 右侧竖版海报卡兜底
      });

    return () => controller.abort();
  }, [backdropLookupSignature, deferEnrich]);

  // 仅挂载「当前帧 + 前后相邻帧」的模糊底图与海报，既保证淡入淡出过渡平滑，
  // 又将 blur-2xl 合成层上限控制在 3 帧以内，避免 8 帧长期常驻 GPU 显存。
  const prevIndex =
    orderedSlides.length > 0
      ? (safeActiveIndex - 1 + orderedSlides.length) % orderedSlides.length
      : -1;
  const nextIndex =
    orderedSlides.length > 0
      ? (safeActiveIndex + 1) % orderedSlides.length
      : -1;

  // 首屏预取全部帧的预告片信息（每批 3 个串行，前端帧先就绪），
  // 支撑「有视频的帧优先排前」；确认无预告片也入客户端缓存，不再重复请求。
  useEffect(() => {
    if (
      typeof fetch === 'undefined' ||
      reducedMotion ||
      !enableTrailer ||
      deferEnrich
    ) {
      return;
    }
    const doubanIds = Array.from(
      new Set(
        slides
          .map((slide) => slide.doubanId)
          .filter((id): id is number => typeof id === 'number' && id > 0),
      ),
    );
    if (doubanIds.length === 0) return;

    let cancelled = false;
    const resolveChunk = async (chunk: number[]) => {
      await Promise.all(
        chunk.map(async (doubanId) => {
          await fetchDoubanTrailer(doubanId);
          const resolved = peekCachedDoubanTrailer(doubanId);
          if (cancelled || !resolved) return;
          setTrailerByDoubanId((prev) =>
            prev[doubanId] === resolved
              ? prev
              : { ...prev, [doubanId]: resolved },
          );
        }),
      );
    };

    (async () => {
      for (let i = 0; i < doubanIds.length; i += 3) {
        if (cancelled) return;
        await resolveChunk(doubanIds.slice(i, i + 3));
      }
    })().catch(() => {
      // 预取失败：各帧维持静态横图，下次 slides 变化时重试
    });

    return () => {
      cancelled = true;
    };
  }, [slides, reducedMotion, enableTrailer, deferEnrich]);

  // 页签切后台时暂停视频层，回前台续播，避免后台白耗带宽
  useEffect(() => {
    const handleVisibilityChange = () => {
      const video = activeVideoRef.current;
      if (!video) return;
      if (document.hidden) {
        video.pause();
      } else {
        video.play().catch(() => {
          // 自动续播被拦截时静默忽略，画面仍有静态横图兜底
        });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  if (orderedSlides.length === 0) {
    if (!loading) return null;
    return (
      <div
        // 高度与真实轮播保持一致，避免数据到达时布局跳动
        className='-mt-1 mb-3 h-[56vw] md:-mt-[68px] w-full animate-pulse rounded-xl bg-[#e5e8ee] sm:h-[47vw] lg:-mt-[70px] lg:h-[38.5vw] lg:min-h-[480px] xl:max-h-[780px] dark:bg-[#292c33]'
        aria-label='推荐加载中'
      />
    );
  }

  const active = orderedSlides[safeActiveIndex];

  // 移动端横滑切换帧位：横向位移占优且超过阈值才触发，纵向滑动仍交给页面自然滚动
  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || orderedSlides.length <= 1) return;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
    const targetIndex = dx < 0 ? nextIndex : prevIndex;
    if (targetIndex >= 0) {
      activateSlide(orderedSlides[targetIndex].key);
    }
  };

  return (
    <section
      aria-label='推荐'
      className='group relative -mx-2 -mt-1 mb-3 md:-mt-[68px] lg:-mx-3 lg:-mt-[70px]'
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      // 键盘聚焦到轮播内（播放按钮/指示条）时暂停自动切换；焦点在容器内部切换时不误重置计时器
      onFocus={() => setFocusWithin(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setFocusWithin(false);
        }
      }}
    >
      <div
        className='relative h-[56vw] touch-pan-y overflow-hidden rounded-xl sm:h-[47vw] lg:h-[38.5vw] lg:min-h-[480px] lg:rounded-none xl:max-h-[780px]'
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {orderedSlides.map((slide, index) => {
          const info = infoByTitle[slide.title.trim()];
          const effectiveBackdrop = info?.backdrop || slide.backdrop || '';
          const effectiveOverview = info?.overview || slide.overview || '';
          const effectiveGenres = info?.genres?.length
            ? info.genres
            : slide.genres;
          const effectiveCast = info?.cast?.length ? info.cast : slide.cast;
          const isActive = index === safeActiveIndex;
          const showMedia =
            index === safeActiveIndex ||
            index === prevIndex ||
            index === nextIndex;
          const posterSrc = processImageUrl(slide.poster);
          // 外链/代理图直连，不经源站 /_next/image（源站并发有限）
          const posterUnoptimized = shouldUseUnoptimizedImage(posterSrc);
          const backdropUnoptimized = effectiveBackdrop
            ? shouldUseUnoptimizedImage(effectiveBackdrop)
            : false;
          // 提取局部常量以便类型收窄：undefined/null 都表示该帧无视频层
          const activeTrailerUrl =
            enableTrailer && isActive && slide.doubanId
              ? (trailerByDoubanId[slide.doubanId] ?? null)
              : null;
          // 无清晰横图且无视频层时，在右侧叠加清晰竖版海报卡片作为视觉锚点
          const showFallbackPosterCard =
            showMedia && !effectiveBackdrop && !activeTrailerUrl;
          return (
            <div
              key={slide.key}
              aria-hidden={!isActive}
              className={`absolute inset-0 transition-opacity duration-700 ease-in-out ${
                isActive ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
            >
              {/* 背景层：海报模糊放大垫底，横图就绪后叠加清晰 16:9 横图 */}
              {showMedia && (
                <Image
                  src={posterSrc}
                  alt=''
                  fill
                  priority={index === 0}
                  unoptimized={posterUnoptimized}
                  referrerPolicy='no-referrer'
                  // 模糊垫底不需要高清：与右侧海报卡共用同一档小图
                  sizes='180px'
                  className='scale-110 object-cover blur-2xl brightness-[0.52]'
                  aria-hidden
                />
              )}
              {showMedia && effectiveBackdrop && (
                <Image
                  src={effectiveBackdrop}
                  alt=''
                  fill
                  unoptimized={backdropUnoptimized}
                  referrerPolicy='no-referrer'
                  sizes='(max-width: 1280px) 100vw, 1280px'
                  className='animate-fade-in object-cover brightness-[0.8]'
                  aria-hidden
                />
              )}
              {/* 预告片视频层：仅当前帧挂载（控制显存/带宽），canplay 后淡入盖过静态横图 */}
              {activeTrailerUrl && !reducedMotion && (
                <video
                  key={`${slide.key}:${activeTrailerUrl}`}
                  ref={activeVideoRef}
                  src={activeTrailerUrl}
                  autoPlay
                  muted={videoMuted}
                  playsInline
                  preload='auto'
                  onLoadedMetadata={(e) => {
                    // 记录实际时长，进度条长度与视频对齐
                    const duration = e.currentTarget.duration;
                    if (Number.isFinite(duration) && duration > 0) {
                      setVideoDurationByKey((prev) =>
                        prev[slide.key] === duration
                          ? prev
                          : { ...prev, [slide.key]: duration },
                      );
                    }
                  }}
                  // 播完即切下一帧（不 loop）：帧停留时长 = 视频实际时长
                  onEnded={() => {
                    if (paused) {
                      // 保留当前链接和焦点；离开轮播后由静态帧计时器恢复切换。
                      setIsVideoReady((prev) => ({
                        ...prev,
                        [slide.key]: false,
                      }));
                      return;
                    }
                    activateSlide(
                      orderedSlides[
                        (safeActiveIndex + 1) % orderedSlides.length
                      ].key,
                    );
                  }}
                  onCanPlay={() =>
                    setIsVideoReady((prev) => ({
                      ...prev,
                      [slide.key]: true,
                    }))
                  }
                  onError={() => {
                    // 代理失效/网络中断：该帧回退静态横图，本次会话不再重试
                    setIsVideoReady((prev) => ({
                      ...prev,
                      [slide.key]: false,
                    }));
                    setTrailerByDoubanId((prev) => ({
                      ...prev,
                      [slide.doubanId as number]: null,
                    }));
                  }}
                  className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-1000 ${
                    isVideoReady[slide.key] ? 'opacity-100' : 'opacity-0'
                  }`}
                  aria-hidden
                />
              )}
              {/* 文案可读性遮罩：移动端全宽轻渐变；lg 起爱奇艺式左黑渐变。
                  基色统一用侧栏底色 #111214 且起点全不透明——
                  菜单栏 → banner 左缘 → 底部暗条三段同色无缝 */}
              <div
                className='pointer-events-none absolute inset-0 bg-gradient-to-r from-[#111214]/55 via-[#111214]/15 to-transparent lg:hidden'
                aria-hidden
              />
              {/* 左黑渐变：单层多段渐变（0-96px 实色接侧栏 → 向右渐透明），
                  不再拆分实色/渐变两个 div——相邻拼块会有亚像素渲染缝 */}
              <div
                className='pointer-events-none absolute inset-y-0 left-0 hidden w-[90%] lg:block'
                aria-hidden
                style={{
                  // 实色段用百分比（≈6%）：小屏/大屏等比伸缩，避免固定 px 显示不均匀
                  background:
                    'linear-gradient(to right, #111214 0%, #111214 6%, rgba(17,18,20,0.6) 55%, rgba(17,18,20,0) 100%)',
                }}
              />
              {/* 爱奇艺式底部独立暗条：缩略图卡片的落座区。
                  主体 100% 实色（全宽统一底色，杜绝接缝亮度差），仅顶部 28px 渐变过渡入图区 */}
              <div
                className='pointer-events-none absolute inset-x-0 bottom-0 hidden lg:block'
                style={{ height: 'calc(6.5vw + 42px)', maxHeight: 175 }}
                aria-hidden
              >
                <div className='absolute inset-x-0 bottom-0 top-7 bg-[#111214]' />
                <div className='absolute inset-x-0 bottom-7 top-0 bg-gradient-to-b from-transparent to-[#111214]' />
              </div>
              {/* 前景：左文案 + 无横图时右侧高清竖版海报卡兜底 */}
              <div className='relative flex h-full items-end justify-between gap-6 px-5 pb-12 sm:px-8 sm:pb-6 lg:px-10 lg:pb-[240px]'>
                <div className='max-w-[64%] text-white sm:max-w-[58%] lg:max-w-[30%]'>
                  <h2 className='line-clamp-2 text-xl font-bold drop-shadow-md sm:text-2xl lg:text-4xl xl:text-[42px] xl:leading-[1.15]'>
                    {slide.title}
                  </h2>
                  <div className='mt-2 flex flex-wrap items-center gap-2 sm:mt-3'>
                    {slide.rate && (
                      <span className='inline-flex items-center rounded bg-[#00b84d] px-1.5 py-0.5 text-xs font-bold text-white'>
                        {slide.rate}分
                      </span>
                    )}
                    <span className='rounded border border-white/40 px-1.5 py-0.5 text-xs text-white/90'>
                      {slide.kind === 'continue'
                        ? '继续观看'
                        : slide.badgeLabel || '电影'}
                    </span>
                    {effectiveGenres?.length ? (
                      <span className='text-xs text-white/85 sm:text-sm'>
                        {effectiveGenres.slice(0, 3).join(' · ')}
                      </span>
                    ) : null}
                  </div>
                  <p className='mt-2 line-clamp-1 text-xs text-white/70 sm:text-sm'>
                    {slide.kind === 'continue'
                      ? slide.episodeLabel || '从上次的地方继续'
                      : slide.year}
                  </p>
                  {((effectiveCast?.length ?? 0) > 0 || effectiveOverview) && (
                    <p className='mt-2 line-clamp-2 text-xs leading-relaxed text-white/80 sm:text-sm lg:text-[15px]'>
                      {[
                        effectiveCast?.length
                          ? effectiveCast.slice(0, 3).join(' ')
                          : '',
                        effectiveOverview,
                      ]
                        .filter(Boolean)
                        .join(' ｜ ')}
                    </p>
                  )}
                </div>

                {/* 无横图视觉兜底：右侧高清竖版海报卡，消除大面积纯模糊色块的空洞感 */}
                {showFallbackPosterCard && (
                  <div
                    data-testid='hero-fallback-poster-card'
                    className='pointer-events-none relative mr-1 shrink-0 overflow-hidden rounded-xl border border-white/20 bg-black/30 shadow-[0_20px_50px_rgba(0,0,0,0.65)] aspect-[2/3] h-[140px] sm:h-[210px] lg:mr-4 lg:h-[17vw]'
                    aria-hidden
                  >
                    <Image
                      src={posterSrc}
                      alt=''
                      fill
                      unoptimized={posterUnoptimized}
                      referrerPolicy='no-referrer'
                      sizes='(max-width: 640px) 96px, (max-width: 1024px) 150px, 260px'
                      className='object-cover'
                    />
                  </div>
                )}
              </div>
              {/* 爱奇艺式整帧可点：点击 banner 任意位置即进入播放页（关闭默认逐帧带参预取，改由共享 /play 路由预取避免首屏并发轰炸） */}
              <Link
                href={slide.href}
                prefetch={false}
                // 隐藏帧的链接移出 Tab 序列，避免键盘聚焦到不可见元素
                tabIndex={isActive ? undefined : -1}
                onMouseEnter={() => triggerPlayRoutePrefetch(appRouter)}
                onPointerDown={() => triggerPlayRoutePrefetch(appRouter)}
                onClick={(e) => {
                  // banner 播放漏斗起点：帧位 + 类型（片名等由 lib 层脱敏）
                  analytics.trackFeatureUsage('banner_play_click', true, {
                    slide_index: index,
                    slide_kind: slide.kind,
                    source: 'banner',
                  });
                  if (
                    e.button === 0 &&
                    !e.metaKey &&
                    !e.ctrlKey &&
                    !e.shiftKey &&
                    !e.altKey
                  ) {
                    if (slide.onSelect) {
                      e.preventDefault();
                      slide.onSelect();
                    } else {
                      prefetchPlayTarget(slide.href);
                    }
                  }
                }}
                className='absolute inset-0'
              >
                <span className='sr-only'>播放 {slide.title}</span>
              </Link>
            </div>
          );
        })}

        {/* 预告片静音切换（有视频层的当前帧才显示） */}
        {enableTrailer &&
          active?.doubanId &&
          !reducedMotion &&
          trailerByDoubanId[active.doubanId] && (
            <button
              type='button'
              aria-label={videoMuted ? '开启预告片声音' : '静音预告片'}
              onClick={() => {
                setVideoMuted((muted) => !muted);
                if (active.doubanId) {
                  analytics.trackFeatureUsage('banner_trailer_mute', true, {
                    muted: !videoMuted,
                  });
                }
              }}
              className='absolute bottom-10 right-4 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur transition-colors hover:bg-black/60 lg:bottom-[calc(6.5vw+52px)] lg:right-6'
            >
              {videoMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
          )}

        {/* 底部指示：爱奇艺式缩略图卡片条（桌面端），点击即播放 */}
        {orderedSlides.length > 1 && (
          <div className='absolute inset-x-0 bottom-0 z-10 hidden px-6 pb-5 lg:block'>
            <div className='scrollbar-hide flex gap-3 overflow-x-auto'>
              {orderedSlides.map((slide, index) => {
                const isActive = index === safeActiveIndex;
                const thumbInfo = infoByTitle[slide.title.trim()];
                const thumbSrc = processImageUrl(
                  thumbInfo?.backdrop || slide.backdrop || slide.poster,
                );
                const thumbUnoptimized = shouldUseUnoptimizedImage(thumbSrc);
                // 当前帧的视频层状态：进度条按时长模式渲染的依据
                const activeVideoReady = isActive && !!isVideoReady[slide.key];
                const videoDuration = isActive
                  ? (videoDurationByKey[slide.key] ?? 0)
                  : 0;
                return (
                  <Link
                    key={slide.key}
                    href={slide.href}
                    prefetch={false}
                    aria-label={`播放 ${slide.title}`}
                    aria-current={isActive}
                    // 爱奇艺式预览：鼠标移到卡片上 banner 即切到该帧，同时确保 /play 路由已预取
                    onMouseEnter={() => {
                      activateSlide(slide.key);
                      triggerPlayRoutePrefetch(appRouter);
                    }}
                    onPointerDown={() => triggerPlayRoutePrefetch(appRouter)}
                    onClick={(e) => {
                      // 缩略图卡片与 banner 主体共用播放漏斗埋点，来源区分
                      analytics.trackFeatureUsage('banner_play_click', true, {
                        slide_index: index,
                        slide_kind: slide.kind,
                        source: 'thumb',
                      });
                      if (
                        e.button === 0 &&
                        !e.metaKey &&
                        !e.ctrlKey &&
                        !e.shiftKey &&
                        !e.altKey
                      ) {
                        if (slide.onSelect) {
                          e.preventDefault();
                          slide.onSelect();
                        } else {
                          prefetchPlayTarget(slide.href);
                        }
                      }
                    }}
                    className='group w-[clamp(8rem,11.5vw,15rem)] shrink-0 text-left'
                  >
                    <div
                      className={`relative aspect-[16/9] overflow-hidden rounded-md border-2 transition-all duration-300 ${
                        isActive
                          ? 'border-white shadow-lg shadow-black/40'
                          : 'border-transparent hover:border-white/40'
                      }`}
                    >
                      <Image
                        src={thumbSrc}
                        alt=''
                        fill
                        unoptimized={thumbUnoptimized}
                        referrerPolicy='no-referrer'
                        sizes='(min-width: 1920px) 220px, 180px'
                        className={`object-cover transition-all duration-300 ${
                          isActive
                            ? ''
                            : 'brightness-[0.45] group-hover:brightness-75'
                        }`}
                      />
                      {/* 选中态进度条：视频帧时长=视频实际长度（canplay 后出现，由
                          onEnded 切帧），静态帧维持 5s 定时节奏 */}
                      {isActive && (!activeVideoReady || videoDuration > 0) && (
                        <div
                          key={`${slide.key}:${activeVideoReady ? 'video' : 'static'}`}
                          className='hero-thumb-progress absolute bottom-0 left-0 h-[3px] bg-white'
                          style={{
                            ...(activeVideoReady && videoDuration > 0
                              ? { animationDuration: `${videoDuration}s` }
                              : null),
                            ...(!activeVideoReady
                              ? {
                                  animationPlayState: paused
                                    ? 'paused'
                                    : 'running',
                                }
                              : null),
                          }}
                        />
                      )}
                    </div>
                    <span
                      className={`mt-1.5 block truncate text-xs transition-colors ${
                        isActive
                          ? 'font-semibold text-white'
                          : 'text-white/55 group-hover:text-white/85'
                      }`}
                    >
                      {slide.title}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        {/* 底部指示条（移动端保留圆点）；按钮加大触控区，避免误触到视频上 */}
        {orderedSlides.length > 1 && (
          <div className='absolute bottom-2 right-2 z-10 flex items-center lg:hidden'>
            {orderedSlides.map((slide, index) => (
              <button
                key={slide.key}
                type='button'
                aria-label={`帧位${index + 1}：${slide.title}`}
                aria-current={index === safeActiveIndex}
                onClick={() => activateSlide(slide.key)}
                className='group flex items-center justify-center p-2.5'
              >
                <span
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    index === safeActiveIndex
                      ? 'w-6 bg-[#00b84d]'
                      : 'w-1.5 bg-white/50 group-hover:bg-white/80'
                  }`}
                />
              </button>
            ))}
          </div>
        )}
      </div>
      {/* 供无障碍读取当前帧标题 */}
      <span className='sr-only'>{active?.title}</span>
    </section>
  );
}
