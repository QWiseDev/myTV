'use client';

import Image from 'next/image';
import Link from 'next/link';

import { isExternalBannerHref } from '@/lib/hero-banner';
import type { TMDBHeroInfo } from '@/lib/tmdb.client';
import { processImageUrl } from '@/lib/utils';
import { shouldUseUnoptimizedImage } from '@/lib/video-card-utils';
import { triggerPlayRoutePrefetch } from '@/hooks/usePrefetchPlayRoute';

import { handleHeroSlideClick, type HeroSlide } from './types';

interface HeroThumbStripProps {
  slides: HeroSlide[];
  activeIndex: number;
  infoByTitle: Record<string, TMDBHeroInfo>;
  isVideoReady: Record<string, boolean>;
  videoDurationByKey: Record<string, number>;
  paused: boolean;
  onActivateSlide: (key: string) => void;
}

export function HeroThumbStrip({
  slides,
  activeIndex,
  infoByTitle,
  isVideoReady,
  videoDurationByKey,
  paused,
  onActivateSlide,
}: HeroThumbStripProps) {
  if (slides.length <= 1) return null;

  return (
    <>
      {/* 桌面端爱奇艺式缩略图卡片条 */}
      <div className='absolute inset-x-0 bottom-0 z-10 hidden px-6 pb-5 lg:block'>
        <div className='scrollbar-hide flex gap-3 overflow-x-auto'>
          {slides.map((slide, index) => {
            const isActive = index === activeIndex;
            const thumbInfo = infoByTitle[slide.title.trim()];
            const thumbSrc = processImageUrl(
              slide.backdrop || thumbInfo?.backdrop || slide.poster,
            );
            const thumbUnoptimized = shouldUseUnoptimizedImage(thumbSrc);
            const activeVideoReady = isActive && !!isVideoReady[slide.key];
            const videoDuration = isActive
              ? (videoDurationByKey[slide.key] ?? 0)
              : 0;
            const isExternalLink = isExternalBannerHref(slide.href);
            const cardInner = (
              <>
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
                              animationPlayState: paused ? 'paused' : 'running',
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
              </>
            );

            if (isExternalLink) {
              return (
                <a
                  key={slide.key}
                  href={slide.href}
                  target='_blank'
                  rel='noopener noreferrer'
                  aria-label={`播放 ${slide.title}`}
                  aria-current={isActive}
                  onMouseEnter={() => onActivateSlide(slide.key)}
                  onClick={(e) =>
                    handleHeroSlideClick(e, slide, index, 'thumb')
                  }
                  className='group w-[clamp(8rem,11.5vw,15rem)] shrink-0 text-left'
                >
                  {cardInner}
                </a>
              );
            }

            return (
              <Link
                key={slide.key}
                href={slide.href}
                prefetch={false}
                aria-label={`播放 ${slide.title}`}
                aria-current={isActive}
                onMouseEnter={() => {
                  onActivateSlide(slide.key);
                  triggerPlayRoutePrefetch();
                }}
                onPointerDown={() => triggerPlayRoutePrefetch()}
                onClick={(e) => handleHeroSlideClick(e, slide, index, 'thumb')}
                className='group w-[clamp(8rem,11.5vw,15rem)] shrink-0 text-left'
              >
                {cardInner}
              </Link>
            );
          })}
        </div>
      </div>

      {/* 移动端底部圆点指示条 */}
      <div className='absolute bottom-2 right-2 z-10 flex items-center lg:hidden'>
        {slides.map((slide, index) => (
          <button
            key={slide.key}
            type='button'
            aria-label={`帧位${index + 1}：${slide.title}`}
            aria-current={index === activeIndex}
            onClick={() => onActivateSlide(slide.key)}
            className='group flex items-center justify-center p-2.5'
          >
            <span
              className={`h-1.5 rounded-full transition-all duration-300 ${
                index === activeIndex
                  ? 'w-6 bg-[#00b84d]'
                  : 'w-1.5 bg-white/50 group-hover:bg-white/80'
              }`}
            />
          </button>
        ))}
      </div>
    </>
  );
}
