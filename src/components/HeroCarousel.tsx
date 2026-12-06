'use client';

import { Volume2, VolumeX } from 'lucide-react';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { analytics } from '@/lib/analytics';

import { HeroSlideItem } from './hero-carousel/HeroSlideItem';
import { HeroThumbStrip } from './hero-carousel/HeroThumbStrip';
import {
  buildHeroSlides,
  type HeroCarouselProps,
  type HeroContinueItem,
  type HeroRecommendedItem,
  orderHeroSlides,
} from './hero-carousel/types';
import { useHeroMediaEnrich } from './hero-carousel/useHeroMediaEnrich';

export type { HeroContinueItem, HeroRecommendedItem };

const AUTO_ADVANCE_INTERVAL_MS = 5000;

/**
 * 首页爱奇艺式首屏大轮播：模糊海报垫底 + 左文案右海报卡 + 预告片视频层。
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
    () => buildHeroSlides(continueItems, movies, recommendedItems),
    [continueItems, movies, recommendedItems],
  );
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const paused = hovered || focusWithin;

  const [isVideoReady, setIsVideoReady] = useState<Record<string, boolean>>({});
  const [videoDurationByKey, setVideoDurationByKey] = useState<
    Record<string, number>
  >({});
  const [videoMuted, setVideoMuted] = useState(true);
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const [reducedMotion] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  const { infoByTitle, trailerByDoubanId, markTrailerFailed } =
    useHeroMediaEnrich({
      slides,
      deferEnrich,
      enableTrailer,
      reducedMotion,
    });

  const orderedSlides = useMemo(
    () =>
      orderHeroSlides(slides, trailerByDoubanId, infoByTitle, enableTrailer),
    [slides, trailerByDoubanId, infoByTitle, enableTrailer],
  );

  const safeActiveIndex = Math.max(
    0,
    orderedSlides.findIndex((slide) => slide.key === activeKey),
  );

  const activateSlide = useCallback((key: string) => {
    setIsVideoReady((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
    setActiveKey(key);
  }, []);

  useEffect(() => {
    if (paused || reducedMotion || orderedSlides.length <= 1) return undefined;
    const activeSlideKey = orderedSlides[safeActiveIndex]?.key;
    if (activeSlideKey && isVideoReady[activeSlideKey]) return undefined;

    const timer = setInterval(() => {
      if (document.hidden) return;
      activateSlide(
        orderedSlides[(safeActiveIndex + 1) % orderedSlides.length].key,
      );
    }, AUTO_ADVANCE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [
    orderedSlides,
    paused,
    reducedMotion,
    safeActiveIndex,
    isVideoReady,
    activateSlide,
  ]);

  // 页签切后台时暂停视频层，回前台续播，避免后台白耗带宽
  useEffect(() => {
    const handleVisibilityChange = () => {
      const video = activeVideoRef.current;
      if (!video) return;
      if (document.hidden) {
        video.pause();
      } else {
        video.play().catch(() => undefined);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const handleVideoDuration = useCallback(
    (slideKey: string, duration: number) => {
      setVideoDurationByKey((prev) =>
        prev[slideKey] === duration ? prev : { ...prev, [slideKey]: duration },
      );
    },
    [],
  );

  const handleVideoCanPlay = useCallback((slideKey: string) => {
    setIsVideoReady((prev) => ({ ...prev, [slideKey]: true }));
  }, []);

  const handleVideoEnded = useCallback(
    (slideKey: string) => {
      if (paused) {
        setIsVideoReady((prev) => ({ ...prev, [slideKey]: false }));
        return;
      }
      if (orderedSlides.length > 0) {
        activateSlide(
          orderedSlides[(safeActiveIndex + 1) % orderedSlides.length].key,
        );
      }
    },
    [activateSlide, orderedSlides, paused, safeActiveIndex],
  );

  const handleVideoError = useCallback(
    (slideKey: string, doubanId: number) => {
      setIsVideoReady((prev) => ({ ...prev, [slideKey]: false }));
      markTrailerFailed(doubanId);
    },
    [markTrailerFailed],
  );

  if (orderedSlides.length === 0) {
    if (!loading) return null;
    return (
      <div
        className='-mt-1 mb-3 h-[56vw] md:-mt-[68px] w-full animate-pulse rounded-xl bg-[#e5e8ee] sm:h-[47vw] lg:-mt-[70px] lg:h-[38.5vw] lg:min-h-[480px] xl:max-h-[780px] dark:bg-[#292c33]'
        aria-label='推荐加载中'
      />
    );
  }

  const prevIndex =
    (safeActiveIndex - 1 + orderedSlides.length) % orderedSlides.length;
  const nextIndex = (safeActiveIndex + 1) % orderedSlides.length;
  const active = orderedSlides[safeActiveIndex];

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
    activateSlide(orderedSlides[targetIndex].key);
  };

  return (
    <section
      aria-label='推荐'
      className='group relative -mx-2 -mt-1 mb-3 md:-mt-[68px] lg:-mx-3 lg:-mt-[70px]'
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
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
          const isActive = index === safeActiveIndex;
          const showMedia =
            isActive || index === prevIndex || index === nextIndex;
          const activeTrailerUrl =
            enableTrailer && isActive && slide.doubanId
              ? (trailerByDoubanId[slide.doubanId] ?? null)
              : null;

          return (
            <HeroSlideItem
              key={slide.key}
              slide={slide}
              index={index}
              isActive={isActive}
              showMedia={showMedia}
              info={infoByTitle[slide.title.trim()]}
              activeTrailerUrl={activeTrailerUrl}
              reducedMotion={reducedMotion}
              videoMuted={videoMuted}
              isVideoReady={Boolean(isVideoReady[slide.key])}
              activeVideoRef={activeVideoRef}
              appRouter={appRouter}
              onVideoDuration={handleVideoDuration}
              onVideoEnded={handleVideoEnded}
              onVideoCanPlay={handleVideoCanPlay}
              onVideoError={handleVideoError}
            />
          );
        })}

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

        <HeroThumbStrip
          slides={orderedSlides}
          activeIndex={safeActiveIndex}
          infoByTitle={infoByTitle}
          isVideoReady={isVideoReady}
          videoDurationByKey={videoDurationByKey}
          paused={paused}
          appRouter={appRouter}
          onActivateSlide={activateSlide}
        />
      </div>
      <span className='sr-only'>{active?.title}</span>
    </section>
  );
}
