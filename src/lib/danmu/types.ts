export interface PlatformUrl {
  platform: string;
  url: string;
}

export interface DanmuItem {
  text: string;
  time: number;
  color?: string;
  mode?: number;
}

type KlmDanmuComment = {
  p?: string;
  m?: string;
  text?: string;
  t?: number;
  time?: number;
  color?: string | number;
  mode?: number;
};

type KlmDanmuSegment = {
  type?: string;
  segment_start: number;
  segment_end: number;
  url: string;
};

type KlmDanmuResponse = {
  success?: boolean;
  errorCode?: number;
  count?: number;
  comments?:
    | KlmDanmuComment[]
    | {
        type?: string;
        duration?: number;
        segmentList?: KlmDanmuSegment[];
      };
  danmuku?: KlmDanmuComment[];
  videoDuration?: number;
};

type KlmDanmuLoadMetadata = {
  episodeId?: string;
  videoUrl?: string;
  videoDuration?: number;
  partial?: boolean;
  segments?: Array<{
    start: number;
    end: number;
  }>;
  loadedSegments?: number[];
};

type KlmDanmuLoadResult = {
  danmu: DanmuItem[];
  metadata?: KlmDanmuLoadMetadata;
};

type KlmEpisode = {
  episodeId?: number | string;
  episodeTitle?: string;
};

type KlmEpisodeMatch = KlmEpisode & {
  animeTitle?: string;
};

type KlmMatchResponse = {
  success?: boolean;
  isMatched?: boolean;
  matches?: KlmEpisodeMatch[];
};

type KlmSearchEpisodesResponse = {
  success?: boolean;
  animes?: Array<{
    animeTitle?: string;
    episodes?: KlmEpisode[];
  }>;
};

type KlmResolvedEpisode = {
  episodeId: string;
  animeTitle?: string;
  episodeTitle?: string;
};

export type {
  KlmDanmuComment,
  KlmDanmuLoadMetadata,
  KlmDanmuLoadResult,
  KlmDanmuResponse,
  KlmDanmuSegment,
  KlmEpisode,
  KlmEpisodeMatch,
  KlmMatchResponse,
  KlmResolvedEpisode,
  KlmSearchEpisodesResponse,
};
