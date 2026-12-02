'use client';

import type { MutableRefObject } from 'react';
import { useMemo, useRef } from 'react';

import {
  createFrontendTool,
  formatPlaybackTime,
  type FrontendAgentTool,
} from '@/lib/ai-agent/client';
import { TOOL_DEFINITIONS } from '@/lib/ai-agent/tool-definitions';
import type { PlayRecord, SearchResult } from '@/lib/types';
import { useSiteAiTools } from '@/hooks/useSiteAiTools';

import type { BangumiDetails, MovieDetails } from '@/app/play/types';
import type { ArtPlayerLike } from '@/app/play/utils/danmakuRuntime';

export interface PlayPageAiContextSource {
  videoTitle: string;
  videoYear?: string;
  videoDoubanId?: number | null;
  currentSource: string;
  currentId: string;
  currentEpisodeIndex: number;
  totalEpisodes: number;
  videoDuration: number;
  detail: SearchResult | null;
  movieDetails: MovieDetails | null;
  bangumiDetails: BangumiDetails | null;
  availableSources: SearchResult[];
  favorited: boolean;
  playRecords?: Record<string, PlayRecord> | null;
  artPlayerRef: MutableRefObject<ArtPlayerLike | null>;
}

interface LivePlayerSnapshot {
  hasCurrentTime: boolean;
  currentTimeSeconds: number;
  durationSeconds: number;
  isPlaying: boolean | null;
  playbackRate: number | null;
}

function readLivePlayerSnapshot(
  artPlayerRef: MutableRefObject<ArtPlayerLike | null>,
  fallbackDuration: number,
): LivePlayerSnapshot {
  const player = artPlayerRef.current as
    | (ArtPlayerLike & {
        playing?: boolean;
        playbackRate?: number;
        currentTime?: number;
        duration?: number;
        video?: HTMLVideoElement;
      })
    | null;

  const videoEl = player?.video;
  const rawCurrentTime =
    typeof videoEl?.currentTime === 'number' &&
    Number.isFinite(videoEl.currentTime)
      ? videoEl.currentTime
      : typeof player?.currentTime === 'number' &&
          Number.isFinite(player.currentTime)
        ? player.currentTime
        : null;

  const rawDuration =
    typeof videoEl?.duration === 'number' &&
    Number.isFinite(videoEl.duration) &&
    videoEl.duration > 0
      ? videoEl.duration
      : typeof player?.duration === 'number' &&
          Number.isFinite(player.duration) &&
          player.duration > 0
        ? player.duration
        : fallbackDuration;

  const isPlaying =
    typeof videoEl?.paused === 'boolean'
      ? !videoEl.paused
      : typeof player?.playing === 'boolean'
        ? player.playing
        : null;

  const playbackRate =
    typeof videoEl?.playbackRate === 'number' &&
    Number.isFinite(videoEl.playbackRate)
      ? videoEl.playbackRate
      : typeof player?.playbackRate === 'number' &&
          Number.isFinite(player.playbackRate)
        ? player.playbackRate
        : null;

  return {
    hasCurrentTime: rawCurrentTime !== null,
    currentTimeSeconds: Math.max(0, Math.round(rawCurrentTime ?? 0)),
    durationSeconds: Math.max(0, Math.round(rawDuration || 0)),
    isPlaying,
    playbackRate,
  };
}

export function getPlaybackProgressReply(ctx: PlayPageAiContextSource): string {
  const live = readLivePlayerSnapshot(ctx.artPlayerRef, ctx.videoDuration);
  const title = ctx.detail?.title || ctx.videoTitle || '当前影片';
  const total = ctx.totalEpisodes || ctx.detail?.episodes?.length || 0;
  const episode =
    total > 1 ? `第 ${ctx.currentEpisodeIndex + 1} 集（共 ${total} 集）` : '';
  const subject = `《${title}》${episode}`;
  if (!live.hasCurrentTime) return `${subject}，播放器暂时还没有进度信息。`;
  const elapsed = formatPlaybackTime(live.currentTimeSeconds);
  const duration =
    live.durationSeconds > 0
      ? ` / ${formatPlaybackTime(live.durationSeconds)}`
      : '';
  return `${subject}，已看到 ${elapsed}${duration}。`;
}

function buildNearbyEpisodes(
  titles: string[] | undefined,
  currentIndex: number,
  totalEpisodes: number,
) {
  if (totalEpisodes <= 0) return [];
  const start = Math.max(0, currentIndex - 3);
  const end = Math.min(totalEpisodes, currentIndex + 5);
  const list: Array<{
    episodeNumber: number;
    title: string;
    current: boolean;
  }> = [];
  for (let i = start; i < end; i += 1) {
    list.push({
      episodeNumber: i + 1,
      title: titles?.[i]?.trim() || `第${i + 1}集`,
      current: i === currentIndex,
    });
  }
  return list;
}

/**
 * 为播放页注册前端 AI Agent 工具集：
 * 在通用全站工具（useSiteAiTools）基础上，额外注入播放页专属的实时播放上下文工具 get_playback_info。
 */
export function usePlayPageAiTools(
  source: PlayPageAiContextSource,
): FrontendAgentTool[] {
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const siteTools = useSiteAiTools({
    getPlayRecords: () => sourceRef.current.playRecords,
    defaultPath: '/play',
  });

  const getPlaybackInfoTool = useMemo(
    () =>
      createFrontendTool({
        ...TOOL_DEFINITIONS.get_playback_info,
        label: '读取当前播放信息',
        execute: async (args, signal) => {
          const ctx = sourceRef.current;
          const live = readLivePlayerSnapshot(
            ctx.artPlayerRef,
            ctx.videoDuration,
          );

          let movieDetails = ctx.movieDetails;
          const shouldFetchDouban = args.fetchDoubanDetailsIfMissing !== false;
          if (!movieDetails && shouldFetchDouban && ctx.videoDoubanId) {
            const doubanController = new AbortController();
            const onOuterAbort = () => doubanController.abort();
            signal?.addEventListener('abort', onOuterAbort, { once: true });
            const doubanTimer = setTimeout(
              () => doubanController.abort(),
              6000,
            );
            try {
              const res = await fetch(
                `/api/douban/details?id=${encodeURIComponent(String(ctx.videoDoubanId))}`,
                { signal: doubanController.signal },
              );
              if (res.ok) {
                const parsed = (await res.json()) as {
                  data?: MovieDetails;
                } & Partial<MovieDetails>;
                movieDetails = (parsed.data || parsed) as MovieDetails;
              }
            } catch {
              // 豆瓣详情拉取失败或超时不影响已有播放页信息返回
            } finally {
              clearTimeout(doubanTimer);
              signal?.removeEventListener('abort', onOuterAbort);
            }
          }

          const totalEpisodes =
            ctx.totalEpisodes || ctx.detail?.episodes?.length || 0;
          const currentEpisodeNumber =
            totalEpisodes > 0 ? ctx.currentEpisodeIndex + 1 : 1;
          const currentEpisodeTitle =
            ctx.detail?.episodes_titles?.[ctx.currentEpisodeIndex]?.trim() ||
            (totalEpisodes > 1 ? `第${currentEpisodeNumber}集` : '正片');

          const progressPercent =
            live.durationSeconds > 0
              ? Number(
                  (
                    (live.currentTimeSeconds / live.durationSeconds) *
                    100
                  ).toFixed(1),
                )
              : null;

          const casts = movieDetails?.casts || movieDetails?.cast || [];

          return {
            title: ctx.detail?.title || ctx.videoTitle || '未知影片',
            year: ctx.videoYear || ctx.detail?.year || movieDetails?.year || '',
            mediaType: totalEpisodes > 1 ? '剧集/多集视频' : '电影/单集视频',
            category: ctx.detail?.class || ctx.detail?.type_name || '',
            remarks: ctx.detail?.remarks || '',
            doubanId: ctx.videoDoubanId || ctx.detail?.douban_id || null,
            favorited: ctx.favorited,
            playback: {
              currentEpisodeNumber,
              currentEpisodeTitle,
              totalEpisodes,
              currentTimeSeconds: live.currentTimeSeconds,
              currentTimeFormatted: formatPlaybackTime(live.currentTimeSeconds),
              durationSeconds: live.durationSeconds,
              durationFormatted: formatPlaybackTime(live.durationSeconds),
              progressPercent,
              status:
                live.isPlaying === null
                  ? 'unknown'
                  : live.isPlaying
                    ? 'playing'
                    : 'paused',
              playbackRate: live.playbackRate,
              nearbyEpisodes: buildNearbyEpisodes(
                ctx.detail?.episodes_titles,
                ctx.currentEpisodeIndex,
                totalEpisodes,
              ),
            },
            source: {
              currentSourceKey: ctx.currentSource,
              currentSourceName: ctx.detail?.source_name || ctx.currentSource,
              currentVideoId: ctx.currentId,
              availableSourcesCount: ctx.availableSources.length,
              availableSources: ctx.availableSources.slice(0, 12).map((s) => ({
                key: s.source,
                name: s.source_name || s.source,
                episodesCount: s.episodes?.length || 0,
                remarks: s.remarks || '',
              })),
            },
            details: {
              rating:
                movieDetails?.rate ||
                ctx.bangumiDetails?.rating?.score ||
                (ctx.detail?.metadata?.vote_average
                  ? String(ctx.detail.metadata.vote_average)
                  : ''),
              intro:
                movieDetails?.intro ||
                ctx.bangumiDetails?.summary ||
                ctx.detail?.desc ||
                '',
              directors: movieDetails?.directors || [],
              screenwriters: movieDetails?.screenwriters || [],
              casts: casts.slice(0, 12),
              genres:
                movieDetails?.genres ||
                ctx.bangumiDetails?.tags?.map((t) => t.name).slice(0, 10) ||
                [],
              countries: movieDetails?.countries || [],
              languages: movieDetails?.languages || [],
              firstAired:
                movieDetails?.first_aired || ctx.bangumiDetails?.date || '',
              episodeLength:
                movieDetails?.episode_length ||
                movieDetails?.movie_duration ||
                '',
            },
            pageUrl: typeof window !== 'undefined' ? window.location.href : '',
          };
        },
      }),
    [],
  );

  return useMemo<FrontendAgentTool[]>(
    () => [getPlaybackInfoTool, ...siteTools],
    [getPlaybackInfoTool, siteTools],
  );
}
