/**
 * 统一状态管理 Hook
 * 使用单一 useReducer 收口播放页的全部页面级状态（视频信息、媒体源列表、播放器加载态、弹幕开关、详情面板与 UI 开关），
 * 消除原先 reducer 与 PlayPageClient 散装 useState 割裂的问题。
 */

import { type Dispatch, type SetStateAction, useMemo, useReducer } from 'react';

import type { SearchResult } from '@/lib/types';

import type {
  BangumiDetails,
  DanmakuConfig,
  MovieDetails,
  PlaybackInfo,
  PlayerState,
  SpeedTestProgress,
  VideoInfo,
} from '../types';

export type VideoLoadingStage = 'initing' | 'sourceChanging';

// ==================== State 定义 ====================

export interface PlayPageState {
  /** 视频信息 */
  video: VideoInfo;

  /** 播放状态（仅保留页面层真实消费的集数与总时长，高频 currentTime 由播放器实例承载） */
  playback: Pick<PlaybackInfo, 'currentEpisode' | 'duration'>;

  /** 页面级加载与错误状态 */
  player: PlayerState & {
    speedTestProgress: SpeedTestProgress | null;
  };

  /** 当前剧集详情、多源列表与视频级加载状态 */
  media: {
    detail: SearchResult | null;
    availableSources: SearchResult[];
    isVideoLoading: boolean;
    videoLoadingStage: VideoLoadingStage;
    sourceSearchLoading: boolean;
    sourceSearchError: string | null;
  };

  /** 弹幕开关状态 */
  danmaku: Pick<DanmakuConfig, 'enabled'>;

  /** 页面级 UI 开关（高频滚动状态已隔离到 PlayBackToTop 叶子组件） */
  ui: {
    isSkipSettingOpen: boolean;
    hasOpenedInfoOverlay: boolean;
  };

  /** 豆瓣 / Bangumi 扩展详情 */
  details: {
    movie: MovieDetails | null;
    bangumi: BangumiDetails | null;
    loadingMovie: boolean;
    loadingBangumi: boolean;
  };
}

// ==================== Action 定义 ====================

export type PlayPageAction =
  | { type: 'SET_VIDEO_INFO'; payload: Partial<VideoInfo> }
  | { type: 'SET_VIDEO_URL'; payload: string }
  | {
      type: 'SET_PLAYBACK_INFO';
      payload: Partial<Pick<PlaybackInfo, 'currentEpisode' | 'duration'>>;
    }
  | { type: 'SET_EPISODE'; payload: number }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_LOADING_STAGE'; payload: PlayerState['loadingStage'] }
  | { type: 'SET_LOADING_MESSAGE'; payload: string }
  | { type: 'SET_SPEED_TEST_PROGRESS'; payload: SpeedTestProgress | null }
  | { type: 'SET_DETAIL'; payload: SearchResult | null }
  | { type: 'SET_AVAILABLE_SOURCES'; payload: SetStateAction<SearchResult[]> }
  | { type: 'SET_IS_VIDEO_LOADING'; payload: boolean }
  | { type: 'SET_VIDEO_LOADING_STAGE'; payload: VideoLoadingStage }
  | { type: 'SET_SOURCE_SEARCH_LOADING'; payload: boolean }
  | { type: 'SET_SOURCE_SEARCH_ERROR'; payload: string | null }
  | {
      type: 'SET_DANMAKU_CONFIG';
      payload: Partial<Pick<DanmakuConfig, 'enabled'>>;
    }
  | { type: 'SET_SKIP_SETTING_OPEN'; payload: boolean }
  | { type: 'MARK_INFO_OVERLAY_OPENED' }
  | { type: 'SET_MOVIE_DETAILS'; payload: MovieDetails | null }
  | { type: 'SET_BANGUMI_DETAILS'; payload: BangumiDetails | null }
  | { type: 'SET_LOADING_MOVIE'; payload: boolean }
  | { type: 'SET_LOADING_BANGUMI'; payload: boolean };

// ==================== 默认初始状态 ====================

const defaultInitialState: PlayPageState = {
  video: {
    url: '',
    title: '',
    cover: '',
    source: '',
    id: '',
    doubanId: null,
    year: '',
    searchTitle: '',
  },
  playback: {
    currentEpisode: 0,
    duration: 0,
  },
  player: {
    loading: false,
    error: null,
    loadingStage: undefined,
    loadingMessage: undefined,
    speedTestProgress: null,
  },
  media: {
    detail: null,
    availableSources: [],
    isVideoLoading: true,
    videoLoadingStage: 'initing',
    sourceSearchLoading: false,
    sourceSearchError: null,
  },
  danmaku: {
    enabled: true,
  },
  ui: {
    isSkipSettingOpen: false,
    hasOpenedInfoOverlay: false,
  },
  details: {
    movie: null,
    bangumi: null,
    loadingMovie: false,
    loadingBangumi: false,
  },
};

// ==================== Reducer ====================

function playPageReducer(
  state: PlayPageState,
  action: PlayPageAction,
): PlayPageState {
  switch (action.type) {
    case 'SET_VIDEO_INFO':
      return {
        ...state,
        video: { ...state.video, ...action.payload },
      };

    case 'SET_VIDEO_URL':
      if (state.video.url === action.payload) return state;
      return {
        ...state,
        video: { ...state.video, url: action.payload },
      };

    case 'SET_PLAYBACK_INFO':
      return {
        ...state,
        playback: { ...state.playback, ...action.payload },
      };

    case 'SET_EPISODE':
      if (state.playback.currentEpisode === action.payload) return state;
      return {
        ...state,
        playback: { ...state.playback, currentEpisode: action.payload },
      };

    case 'SET_LOADING':
      if (state.player.loading === action.payload) return state;
      return {
        ...state,
        player: { ...state.player, loading: action.payload },
      };

    case 'SET_ERROR':
      if (state.player.error === action.payload) return state;
      return {
        ...state,
        player: { ...state.player, error: action.payload },
      };

    case 'SET_LOADING_STAGE':
      if (state.player.loadingStage === action.payload) return state;
      return {
        ...state,
        player: { ...state.player, loadingStage: action.payload },
      };

    case 'SET_LOADING_MESSAGE':
      if (state.player.loadingMessage === action.payload) return state;
      return {
        ...state,
        player: { ...state.player, loadingMessage: action.payload },
      };

    case 'SET_SPEED_TEST_PROGRESS':
      return {
        ...state,
        player: { ...state.player, speedTestProgress: action.payload },
      };

    case 'SET_DETAIL':
      if (state.media.detail === action.payload) return state;
      return {
        ...state,
        media: { ...state.media, detail: action.payload },
      };

    case 'SET_AVAILABLE_SOURCES': {
      const next =
        typeof action.payload === 'function'
          ? action.payload(state.media.availableSources)
          : action.payload;
      if (state.media.availableSources === next) return state;
      return {
        ...state,
        media: { ...state.media, availableSources: next },
      };
    }

    case 'SET_IS_VIDEO_LOADING':
      if (state.media.isVideoLoading === action.payload) return state;
      return {
        ...state,
        media: { ...state.media, isVideoLoading: action.payload },
      };

    case 'SET_VIDEO_LOADING_STAGE':
      if (state.media.videoLoadingStage === action.payload) return state;
      return {
        ...state,
        media: { ...state.media, videoLoadingStage: action.payload },
      };

    case 'SET_SOURCE_SEARCH_LOADING':
      if (state.media.sourceSearchLoading === action.payload) return state;
      return {
        ...state,
        media: { ...state.media, sourceSearchLoading: action.payload },
      };

    case 'SET_SOURCE_SEARCH_ERROR':
      if (state.media.sourceSearchError === action.payload) return state;
      return {
        ...state,
        media: { ...state.media, sourceSearchError: action.payload },
      };

    case 'SET_DANMAKU_CONFIG':
      return {
        ...state,
        danmaku: { ...state.danmaku, ...action.payload },
      };

    case 'SET_SKIP_SETTING_OPEN':
      if (state.ui.isSkipSettingOpen === action.payload) return state;
      return {
        ...state,
        ui: { ...state.ui, isSkipSettingOpen: action.payload },
      };

    case 'MARK_INFO_OVERLAY_OPENED':
      if (state.ui.hasOpenedInfoOverlay) return state;
      return {
        ...state,
        ui: { ...state.ui, hasOpenedInfoOverlay: true },
      };

    case 'SET_MOVIE_DETAILS':
      return {
        ...state,
        details: { ...state.details, movie: action.payload },
      };

    case 'SET_BANGUMI_DETAILS':
      return {
        ...state,
        details: { ...state.details, bangumi: action.payload },
      };

    case 'SET_LOADING_MOVIE':
      if (state.details.loadingMovie === action.payload) return state;
      return {
        ...state,
        details: { ...state.details, loadingMovie: action.payload },
      };

    case 'SET_LOADING_BANGUMI':
      if (state.details.loadingBangumi === action.payload) return state;
      return {
        ...state,
        details: { ...state.details, loadingBangumi: action.payload },
      };

    default:
      return state;
  }
}

// ==================== Hook ====================

export interface UsePlayerStateReturn {
  state: PlayPageState;
  dispatch: Dispatch<PlayPageAction>;
  actions: {
    setVideoInfo: (info: Partial<VideoInfo>) => void;
    setVideoUrl: (url: string) => void;
    setPlaybackInfo: (
      info: Partial<Pick<PlaybackInfo, 'currentEpisode' | 'duration'>>,
    ) => void;
    setEpisode: (index: number) => void;
    setLoading: (loading: boolean) => void;
    setError: (error: string | null) => void;
    setLoadingStage: (stage: PlayerState['loadingStage']) => void;
    setLoadingMessage: (message: string) => void;
    setSpeedTestProgress: (progress: SpeedTestProgress | null) => void;
    setDetail: (detail: SearchResult | null) => void;
    setAvailableSources: Dispatch<SetStateAction<SearchResult[]>>;
    setIsVideoLoading: (loading: boolean) => void;
    setVideoLoadingStage: (stage: VideoLoadingStage) => void;
    setSourceSearchLoading: (loading: boolean) => void;
    setSourceSearchError: (error: string | null) => void;
    setDanmakuConfig: (config: Partial<Pick<DanmakuConfig, 'enabled'>>) => void;
    setSkipSettingOpen: (open: boolean) => void;
    markInfoOverlayOpened: () => void;
    setMovieDetails: (details: MovieDetails | null) => void;
    setBangumiDetails: (details: BangumiDetails | null) => void;
    setLoadingMovie: (loading: boolean) => void;
    setLoadingBangumi: (loading: boolean) => void;
  };
}

export const usePlayerState = (
  initialState?: Partial<PlayPageState>,
): UsePlayerStateReturn => {
  const [state, dispatch] = useReducer(playPageReducer, {
    ...defaultInitialState,
    ...initialState,
  });

  const actions = useMemo(
    () => ({
      setVideoInfo: (info: Partial<VideoInfo>) =>
        dispatch({ type: 'SET_VIDEO_INFO', payload: info }),
      setVideoUrl: (url: string) =>
        dispatch({ type: 'SET_VIDEO_URL', payload: url }),
      setPlaybackInfo: (
        info: Partial<Pick<PlaybackInfo, 'currentEpisode' | 'duration'>>,
      ) => dispatch({ type: 'SET_PLAYBACK_INFO', payload: info }),
      setEpisode: (index: number) =>
        dispatch({ type: 'SET_EPISODE', payload: index }),
      setLoading: (loading: boolean) =>
        dispatch({ type: 'SET_LOADING', payload: loading }),
      setError: (error: string | null) =>
        dispatch({ type: 'SET_ERROR', payload: error }),
      setLoadingStage: (stage: PlayerState['loadingStage']) =>
        dispatch({ type: 'SET_LOADING_STAGE', payload: stage }),
      setLoadingMessage: (message: string) =>
        dispatch({ type: 'SET_LOADING_MESSAGE', payload: message }),
      setSpeedTestProgress: (progress: SpeedTestProgress | null) =>
        dispatch({ type: 'SET_SPEED_TEST_PROGRESS', payload: progress }),
      setDetail: (detail: SearchResult | null) =>
        dispatch({ type: 'SET_DETAIL', payload: detail }),
      setAvailableSources: (sources: SetStateAction<SearchResult[]>) =>
        dispatch({ type: 'SET_AVAILABLE_SOURCES', payload: sources }),
      setIsVideoLoading: (loading: boolean) =>
        dispatch({ type: 'SET_IS_VIDEO_LOADING', payload: loading }),
      setVideoLoadingStage: (stage: VideoLoadingStage) =>
        dispatch({ type: 'SET_VIDEO_LOADING_STAGE', payload: stage }),
      setSourceSearchLoading: (loading: boolean) =>
        dispatch({ type: 'SET_SOURCE_SEARCH_LOADING', payload: loading }),
      setSourceSearchError: (error: string | null) =>
        dispatch({ type: 'SET_SOURCE_SEARCH_ERROR', payload: error }),
      setDanmakuConfig: (config: Partial<Pick<DanmakuConfig, 'enabled'>>) =>
        dispatch({ type: 'SET_DANMAKU_CONFIG', payload: config }),
      setSkipSettingOpen: (open: boolean) =>
        dispatch({ type: 'SET_SKIP_SETTING_OPEN', payload: open }),
      markInfoOverlayOpened: () =>
        dispatch({ type: 'MARK_INFO_OVERLAY_OPENED' }),
      setMovieDetails: (details: MovieDetails | null) =>
        dispatch({ type: 'SET_MOVIE_DETAILS', payload: details }),
      setBangumiDetails: (details: BangumiDetails | null) =>
        dispatch({ type: 'SET_BANGUMI_DETAILS', payload: details }),
      setLoadingMovie: (loading: boolean) =>
        dispatch({ type: 'SET_LOADING_MOVIE', payload: loading }),
      setLoadingBangumi: (loading: boolean) =>
        dispatch({ type: 'SET_LOADING_BANGUMI', payload: loading }),
    }),
    [dispatch],
  );

  return { state, dispatch, actions };
};
