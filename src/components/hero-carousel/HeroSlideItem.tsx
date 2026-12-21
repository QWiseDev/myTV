'use client';

import Image from 'next/image';
import Link from 'next/link';
import type { MutableRefObject } from 'react';

import { isExternalBannerHref } from '@/lib/hero-banner';
import type { TMDBHeroInfo } from '@/lib/tmdb.client';
import { processImageUrl } from '@/lib/utils';
import { shouldUseUnoptimizedImage } from '@/lib/video-card-utils';
import { triggerPlayRoutePrefetch } from '@/hooks/usePrefetchPlayRoute';

import { handleHeroSlideClick, type HeroSlide } from './types';

interface HeroSlideItemProps {
  slide: HeroSlide;
  index: number;
  isActive: boolean;
  showMedia: boolean;
  info?: TMDBHeroInfo;
  activeTrailerUrl: string | null;
  reducedMotion: boolean;
  videoMuted: boolean;
  isVideoReady: boolean;
  activeVideoRef: MutableRefObject<HTMLVideoElement | null>;
  onVideoDuration: (slideKey: string, duration: number) => void;
  onVideoEnded: (slideKey: string) => void;
  onVideoCanPlay: (slideKey: string) => void;
  onVideoError: (slideKey: string, doubanId: number) => void;
}

export function HeroSlideItem({
  slide,
  index,
  isActive,
  showMedia,
  info,
  activeTrailerUrl,
  reducedMotion,
  videoMuted,
  isVideoReady,
  activeVideoRef,
  onVideoDuration,
  onVideoEnded,
  onVideoCanPlay,
  onVideoError,
}: HeroSlideItemProps) {
  const effectiveBackdrop = slide.backdrop || info?.backdrop || '';
  const effectiveOverview = slide.overview || info?.overview || '';
  const effectiveGenres = slide.genres?.length ? slide.genres : info?.genres;
  const effectiveCast = slide.cast?.length ? slide.cast : info?.cast;
  const isExternalLink = isExternalBannerHref(slide.href);
  const posterSrc = processImageUrl(slide.poster);
  const posterUnoptimized = shouldUseUnoptimizedImage(posterSrc);
  const backdropUnoptimized = effectiveBackdrop
    ? shouldUseUnoptimizedImage(effectiveBackdrop)
    : false;
  const showFallbackPosterCard =
    showMedia && !effectiveBackdrop && !activeTrailerUrl;

  return (
    <div
      aria-hidden={!isActive}
      className={`absolute inset-0 transition-opacity duration-700 ease-in-out ${
        isActive ? 'opacity-100' : 'pointer-events-none opacity-0'
      }`}
    >
      {showMedia && (
        <Image
          src={posterSrc}
          alt=''
          fill
          priority={index === 0}
          unoptimized={posterUnoptimized}
          referrerPolicy='no-referrer'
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
            const duration = e.currentTarget.duration;
            if (Number.isFinite(duration) && duration > 0) {
              onVideoDuration(slide.key, duration);
            }
          }}
          onEnded={() => onVideoEnded(slide.key)}
          onCanPlay={() => onVideoCanPlay(slide.key)}
          onError={() => onVideoError(slide.key, slide.doubanId as number)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-1000 ${
            isVideoReady ? 'opacity-100' : 'opacity-0'
          }`}
          aria-hidden
        />
      )}

      <div
        className='pointer-events-none absolute inset-0 bg-gradient-to-r from-[#111214]/55 via-[#111214]/15 to-transparent lg:hidden'
        aria-hidden
      />
      <div
        className='pointer-events-none absolute inset-y-0 left-0 hidden w-[90%] lg:block'
        aria-hidden
        style={{
          background:
            'linear-gradient(to right, #111214 0%, #111214 6%, rgba(17,18,20,0.6) 55%, rgba(17,18,20,0) 100%)',
        }}
      />
      <div
        className='pointer-events-none absolute inset-x-0 bottom-0 hidden lg:block'
        style={{ height: 'calc(6.5vw + 42px)', maxHeight: 175 }}
        aria-hidden
      >
        <div className='absolute inset-x-0 bottom-0 top-7 bg-[#111214]' />
        <div className='absolute inset-x-0 bottom-7 top-0 bg-gradient-to-b from-transparent to-[#111214]' />
      </div>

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

      {isExternalLink ? (
        <a
          href={slide.href}
          target='_blank'
          rel='noopener noreferrer'
          tabIndex={isActive ? undefined : -1}
          onClick={(e) => handleHeroSlideClick(e, slide, index, 'banner')}
          className='absolute inset-0'
        >
          <span className='sr-only'>播放 {slide.title}</span>
        </a>
      ) : (
        <Link
          href={slide.href}
          prefetch={false}
          tabIndex={isActive ? undefined : -1}
          onMouseEnter={() => triggerPlayRoutePrefetch()}
          onPointerDown={() => triggerPlayRoutePrefetch()}
          onClick={(e) => handleHeroSlideClick(e, slide, index, 'banner')}
          className='absolute inset-0'
        >
          <span className='sr-only'>播放 {slide.title}</span>
        </Link>
      )}
    </div>
  );
}
