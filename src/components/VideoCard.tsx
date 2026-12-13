import { Heart, Link, Loader2, PlayCircleIcon, Trash2 } from 'lucide-react';
import Image from 'next/image';
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  buildPlayUrl,
  buildVideoCardSubjectUrl,
  cardContainerStyle,
  getVideoCardConfig,
  getVideoCardSearchType,
  navigateVideoCardPlayUrl,
  noPointerStyle,
  noSelectStyle,
  preventContextMenu,
  preventDragStart,
} from '@/lib/video-card-utils';
import { useLongPress } from '@/hooks/useLongPress';
import { useMobileActions } from '@/hooks/useMobileActions';
import { useOptionalAppRouter } from '@/hooks/useOptionalAppRouter';
import { triggerPlayRoutePrefetch } from '@/hooks/usePrefetchPlayRoute';

import AggregateSourceIndicator from '@/components/AggregateSourceIndicator';
import { ImagePlaceholder } from '@/components/ImagePlaceholder';
import MobileActionSheet from '@/components/MobileActionSheet';
import {
  CompletedBadge,
  EpisodeBadge,
  RatingBadge,
  YearBadge,
} from '@/components/VideoCardBadges';

import {
  useVideoCardFavoriteStatus,
  useVideoCardImageState,
  useVideoCardMutations,
  useVideoCardSearchFavoriteStatus,
} from './video-card/useVideoCardState';
import { VideoCardFooter } from './video-card/VideoCardFooter';

export interface VideoCardProps {
  id?: string;
  source?: string;
  title?: string;
  query?: string;
  poster?: string;
  episodes?: number;
  source_name?: string;
  source_names?: string[];
  progress?: number;
  year?: string;
  from: 'playrecord' | 'favorite' | 'search' | 'douban';
  currentEpisode?: number;
  douban_id?: number;
  onDelete?: () => void | Promise<void>;
  rate?: string;
  type?: string;
  isBangumi?: boolean;
  isAggregate?: boolean;
  origin?: 'vod' | 'live';
  remarks?: string;
  priority?: boolean;
  sizes?: string;
}

type ActionSheetPhase = 'closed' | 'open' | 'closing';

const VideoCard = memo(function VideoCard({
  id,
  title = '',
  query = '',
  poster = '',
  episodes,
  source,
  source_name,
  source_names,
  progress = 0,
  year,
  from,
  currentEpisode,
  douban_id,
  onDelete,
  rate,
  type = '',
  isBangumi = false,
  isAggregate = false,
  origin = 'vod',
  remarks,
  priority = false,
  sizes,
}: VideoCardProps) {
  const [actionSheetPhase, setActionSheetPhase] =
    useState<ActionSheetPhase>('closed');
  const [isNavigating, setIsNavigating] = useState(false);
  const navigatingResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const showMobileActions = actionSheetPhase === 'open';
  const renderActionSheet = actionSheetPhase !== 'closed';

  const subjectUrl = buildVideoCardSubjectUrl(douban_id, isBangumi);
  const actualSearchType = getVideoCardSearchType({
    isAggregate,
    episodes,
    type,
  });

  const {
    isLoading,
    imageLoaded,
    imageSrc,
    useUnoptimizedImage,
    handleImageLoad,
    handleImageError,
  } = useVideoCardImageState(poster);

  const [favorited, setFavorited] = useVideoCardFavoriteStatus({
    from,
    source,
    id,
  });
  const { searchFavorited, setSearchFavorited, checkSearchFavoriteStatus } =
    useVideoCardSearchFavoriteStatus({
      from,
      isAggregate,
      source,
      id,
    });

  const { toggleFavorite, deleteRecord } = useVideoCardMutations({
    from,
    source,
    id,
    title,
    sourceName: source_name,
    year,
    poster,
    episodes,
    favorited,
    searchFavorited,
    setFavorited,
    setSearchFavorited,
    onDelete,
  });

  const handleToggleFavorite = useCallback(
    (event: React.MouseEvent): Promise<void> => {
      event.preventDefault();
      event.stopPropagation();
      return toggleFavorite();
    },
    [toggleFavorite],
  );

  const handleDeleteRecord = useCallback(
    (event: React.MouseEvent): Promise<void> => {
      event.preventDefault();
      event.stopPropagation();
      return deleteRecord();
    },
    [deleteRecord],
  );

  const playUrl = useMemo(
    () =>
      buildPlayUrl({
        origin,
        from,
        source,
        id,
        title,
        year,
        doubanId: douban_id,
        searchType: actualSearchType,
        isAggregate,
        query,
      }),
    [
      origin,
      from,
      isAggregate,
      source,
      id,
      title,
      year,
      actualSearchType,
      query,
      douban_id,
    ],
  );

  const appRouter = useOptionalAppRouter();

  useEffect(() => {
    setIsNavigating(false);
    return () => {
      if (navigatingResetTimerRef.current) {
        clearTimeout(navigatingResetTimerRef.current);
        navigatingResetTimerRef.current = null;
      }
    };
  }, [playUrl]);

  const handleClick = useCallback(() => {
    if (playUrl) {
      setIsNavigating(true);
      if (navigatingResetTimerRef.current) {
        clearTimeout(navigatingResetTimerRef.current);
      }
      navigatingResetTimerRef.current = setTimeout(() => {
        navigatingResetTimerRef.current = null;
        setIsNavigating(false);
      }, 6000);
    }
    if (appRouter) {
      navigateVideoCardPlayUrl(playUrl, appRouter);
    } else {
      navigateVideoCardPlayUrl(playUrl);
    }
  }, [appRouter, playUrl]);

  const handlePrimaryLinkClick = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>) => {
      event.stopPropagation();
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      event.preventDefault();
      handleClick();
    },
    [handleClick],
  );

  const handlePlayInNewTab = useCallback(() => {
    if (playUrl) window.open(playUrl, '_blank');
  }, [playUrl]);

  const openMobileActions = useCallback(() => {
    setActionSheetPhase('open');
    void checkSearchFavoriteStatus();
  }, [checkSearchFavoriteStatus]);

  const handleLongPress = useCallback(() => {
    if (!showMobileActions) {
      openMobileActions();
    }
  }, [showMobileActions, openMobileActions]);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      openMobileActions();
      return false;
    },
    [openMobileActions],
  );

  const closeMobileActions = useCallback(() => {
    setActionSheetPhase((currentPhase) =>
      currentPhase === 'open' ? 'closing' : currentPhase,
    );
  }, []);

  const handleMobileActionsExited = useCallback(() => {
    setActionSheetPhase((currentPhase) =>
      currentPhase === 'closing' ? 'closed' : currentPhase,
    );
  }, []);

  const longPressProps = useLongPress({
    onLongPress: handleLongPress,
    onClick: handleClick,
    longPressDelay: 500,
  });

  const config = useMemo(() => getVideoCardConfig(from, rate), [from, rate]);
  const typeLabel =
    type === 'movie'
      ? '电影'
      : type === 'tv'
        ? '剧集'
        : type === 'show'
          ? '综艺'
          : '';
  const subtitleParts = [
    ...(year && !config.showYear ? [year] : []),
    ...(typeLabel ? [typeLabel] : []),
  ];
  const isLiveCard = origin === 'live';
  const actionSheetSources = useMemo(
    () =>
      renderActionSheet && isAggregate && source_names
        ? Array.from(new Set(source_names))
        : undefined,
    [renderActionSheet, isAggregate, source_names],
  );

  const mobileActions = useMobileActions({
    enabled: renderActionSheet,
    config,
    from,
    origin,
    source,
    id,
    doubanId: douban_id,
    isBangumi,
    favorited,
    searchFavorited,
    onPlay: handleClick,
    onPlayNewTab: handlePlayInNewTab,
    onToggleFavorite: toggleFavorite,
    onDeleteRecord: deleteRecord,
  });

  return (
    <>
      <div
        className='group relative w-full rounded-md bg-transparent cursor-pointer transition-all duration-300 ease-in-out hover:-translate-y-1 hover:z-20'
        onClick={handleClick}
        style={cardContainerStyle}
        onContextMenu={handleContextMenu}
        onDragStart={preventDragStart}
      >
        {playUrl && (
          <a
            href={playUrl}
            aria-label={`播放 ${title}`}
            className='absolute inset-0 z-20 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00b84d] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#111214]'
            onMouseEnter={() => {
              if (playUrl.startsWith('/play')) {
                triggerPlayRoutePrefetch(appRouter);
              }
            }}
            onPointerDown={() => {
              if (playUrl.startsWith('/play')) {
                triggerPlayRoutePrefetch(appRouter);
              }
            }}
            onClick={handlePrimaryLinkClick}
            onDragStart={preventDragStart}
            {...longPressProps}
          />
        )}

        <div
          className={`relative aspect-[2/3] overflow-hidden rounded-lg ${
            isLiveCard ? 'ring-1 ring-[#d5d9e0] dark:ring-[#464646]' : ''
          } border border-[#e5e8ee] bg-[#eef0f4] shadow-sm transition-all duration-300 group-hover:border-[#c4ecc8] group-hover:shadow-[0_18px_45px_rgba(48,48,46,0.16)] dark:border-[#3a3d44] dark:bg-[#292c33] dark:group-hover:border-[#1f4a26] dark:group-hover:shadow-[0_18px_45px_rgba(0,0,0,0.34)]`}
          style={noSelectStyle}
          onContextMenu={preventContextMenu}
        >
          <div
            className='absolute inset-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-500 motion-reduce:transition-none pointer-events-none z-10 motion-safe:animate-[card-shimmer_2.5s_ease-in-out_infinite] motion-safe:[animation-play-state:paused] motion-safe:group-hover:[animation-play-state:running] motion-safe:group-focus-within:[animation-play-state:running]'
            style={{
              background:
                'linear-gradient(110deg, transparent 30%, rgba(250,249,245,0.12) 45%, rgba(250,249,245,0.34) 50%, rgba(250,249,245,0.12) 55%, transparent 70%)',
              backgroundSize: '200% 100%',
            }}
          />

          {!isLoading && <ImagePlaceholder aspectRatio='aspect-[2/3]' />}
          <Image
            src={imageSrc}
            alt={title}
            fill
            className={`${
              isLiveCard ? 'object-contain' : 'object-cover'
            } transition-all duration-700 ease-out ${
              imageLoaded
                ? 'opacity-100 blur-0 scale-100'
                : 'opacity-0 blur-md scale-105'
            }`}
            referrerPolicy='no-referrer'
            loading={priority ? undefined : 'lazy'}
            priority={priority}
            unoptimized={useUnoptimizedImage}
            sizes={
              sizes ||
              '(max-width: 640px) 120px, (max-width: 768px) 176px, (max-width: 1024px) 200px, 220px'
            }
            onLoad={handleImageLoad}
            onError={handleImageError}
            style={noPointerStyle}
            onContextMenu={preventContextMenu}
            onDragStart={preventDragStart}
          />

          <div
            className='absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent transition-opacity duration-300 ease-in-out opacity-0 group-hover:opacity-100'
            style={noSelectStyle}
            onContextMenu={preventContextMenu}
          />

          {config.showPlayButton && (
            <div
              className={`absolute inset-0 flex items-center justify-center transition-all duration-300 ease-in-out delay-75 ${
                isNavigating
                  ? 'bg-black/40 opacity-100 scale-100'
                  : 'opacity-0 group-hover:opacity-100 group-hover:scale-100'
              }`}
              style={noSelectStyle}
              onContextMenu={preventContextMenu}
            >
              {isNavigating ? (
                <Loader2
                  size={36}
                  className='animate-spin text-white'
                  style={noSelectStyle}
                  aria-hidden='true'
                />
              ) : (
                <PlayCircleIcon
                  size={50}
                  strokeWidth={0.8}
                  className='text-white fill-transparent transition-all duration-300 ease-out hover:fill-[#00b84d] hover:scale-[1.1]'
                  style={noSelectStyle}
                  onContextMenu={preventContextMenu}
                />
              )}
            </div>
          )}

          {(config.showHeart || config.showCheckCircle) && (
            <div
              className='pointer-events-none absolute bottom-3 right-3 z-[30] flex gap-2 opacity-0 translate-y-2 transition-all duration-300 ease-in-out sm:group-hover:pointer-events-auto sm:group-hover:opacity-100 sm:group-hover:translate-y-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-focus-within:translate-y-0'
              style={noSelectStyle}
              onContextMenu={preventContextMenu}
            >
              {config.showCheckCircle && (
                <button
                  type='button'
                  data-button='true'
                  aria-label={`删除 ${title} 的播放记录`}
                  onClick={handleDeleteRecord}
                  className='inline-flex h-8 w-8 items-center justify-center rounded-full text-white transition-all duration-300 ease-out hover:text-[#00b84d] hover:scale-[1.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white'
                  style={noSelectStyle}
                  onContextMenu={preventContextMenu}
                >
                  <Trash2 aria-hidden='true' size={20} />
                </button>
              )}
              {config.showHeart && from !== 'search' && (
                <button
                  type='button'
                  data-button='true'
                  aria-label={`${favorited ? '取消收藏' : '收藏'} ${title}`}
                  aria-pressed={favorited}
                  onClick={handleToggleFavorite}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-all duration-300 ease-out hover:scale-[1.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                    favorited ? 'text-red-600' : 'text-white hover:text-red-400'
                  }`}
                  style={noSelectStyle}
                  onContextMenu={preventContextMenu}
                >
                  <Heart
                    aria-hidden='true'
                    size={20}
                    className={favorited ? 'fill-current' : 'fill-transparent'}
                  />
                </button>
              )}
            </div>
          )}

          <EpisodeBadge
            episodes={episodes || 0}
            currentEpisode={currentEpisode}
          />

          {config.showYear && (
            <YearBadge
              year={year || ''}
              hasEpisodeBadge={!!(episodes && episodes > 1)}
            />
          )}

          <CompletedBadge remarks={remarks} />

          {config.showRating && rate && <RatingBadge rate={rate} />}

          {config.showDoubanLink && subjectUrl && (
            <a
              href={subjectUrl}
              aria-label={isBangumi ? '打开 Bangumi 详情' : '打开豆瓣详情'}
              target='_blank'
              rel='noopener noreferrer'
              onClick={(e) => e.stopPropagation()}
              className='pointer-events-none absolute top-2 left-2 z-[30] opacity-0 -translate-x-2 transition-all duration-300 ease-in-out delay-100 sm:group-hover:pointer-events-auto sm:group-hover:opacity-100 sm:group-hover:translate-x-0 focus:pointer-events-auto focus:opacity-100 focus:translate-x-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-full'
              style={noSelectStyle}
              onContextMenu={preventContextMenu}
            >
              <div
                className='bg-[#00b84d] text-white text-xs font-bold w-7 h-7 rounded-full flex items-center justify-center shadow-md hover:bg-[#009940] hover:scale-[1.1] transition-all duration-300 ease-out'
                style={noSelectStyle}
                onContextMenu={preventContextMenu}
              >
                <Link size={16} style={noPointerStyle} />
              </div>
            </a>
          )}

          {playUrl &&
            isAggregate &&
            source_names &&
            source_names.length > 0 && (
              <AggregateSourceIndicator
                href={playUrl}
                sourceNames={source_names}
                title={title}
              />
            )}
        </div>

        <VideoCardFooter
          title={title}
          subtitleParts={subtitleParts}
          sourceName={source_name}
          showSourceName={config.showSourceName}
          showProgress={config.showProgress}
          progress={progress}
          isLiveCard={isLiveCard}
        />
      </div>

      {renderActionSheet && (
        <MobileActionSheet
          isOpen={showMobileActions}
          onClose={closeMobileActions}
          onExited={handleMobileActionsExited}
          title={title}
          poster={imageSrc}
          actions={mobileActions}
          sources={actionSheetSources}
          isAggregate={isAggregate}
          sourceName={source_name}
          currentEpisode={currentEpisode}
          totalEpisodes={episodes}
          origin={origin}
        />
      )}
    </>
  );
});

export default VideoCard;
