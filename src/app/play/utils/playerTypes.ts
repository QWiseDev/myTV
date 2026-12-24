import type Artplayer from 'artplayer';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';

import type { SearchResult } from '@/lib/types';

import type {
  ArtPlayerLike,
  DanmakuItemLike,
  DanmakuPluginLike,
} from './danmakuRuntime';
import type { PlayerMediaSwitchResult } from './playerSwitch';

export type PlayArtplayer = Artplayer &
  ArtPlayerLike & {
    notice: {
      show: string;
    };
    $video?: HTMLVideoElement;
  };

export type SourceChangeInitiator = 'user' | 'auto';

export interface SourceChangeOptions {
  /** 发起方：用户手动点击换源，或当前源播放失败后的自动换源 */
  initiatedBy?: SourceChangeInitiator;
}

export interface SourceChangeOwner {
  by: SourceChangeInitiator;
  source: string;
  id: string;
}

export type DanmakuPluginSnapshot = Pick<
  DanmakuPluginLike,
  'isHide' | 'isStop' | 'option'
>;

export type PlayerMemoryPressure = 'low' | 'medium' | 'high' | 'critical';

export interface PlayerAnalyticsHandlers {
  handlePlay: (position?: number, quality?: string) => void;
  handlePause: (
    position?: number,
    reason?: 'user' | 'buffering' | 'error',
  ) => void;
  trackProgress: (value: number) => void;
  trackComplete?: () => void;
  handleVolumeChange: (volume: number) => void;
  handleSpeedChange: (speed: number) => void;
  handleBufferStart: () => void;
  handleBufferEnd: (duration: number) => void;
  handleSeek: (fromPosition: number, toPosition: number) => void;
  handleFullscreenToggle: (isFullscreen: boolean) => void;
  handleQualityChange: (fromQuality: string, toQuality: string) => void;
  handlePlayerError: (
    errorType: string,
    errorMessage: string,
    context?: Record<string, unknown>,
  ) => void;
}

/** playerSessionLifecycle 所需的最小宿主能力（切断 utils -> hooks 反向依赖） */
export interface PlayerSessionHost {
  videoUrl: string;
  videoTitle: string;
  videoCover: string;
  detail: SearchResult | null;
  currentSource: string;
  currentId: string;
  currentEpisodeIndex: number | null;
  artPlayerRef: MutableRefObject<PlayArtplayer | null>;
  availableSourcesRef: MutableRefObject<SearchResult[]>;
  currentEpisodeIndexRef: MutableRefObject<number>;
  resumeTimeRef: MutableRefObject<number | null>;
  switchPromiseRef: MutableRefObject<Promise<PlayerMediaSwitchResult> | null>;
  danmuPluginStateRef: MutableRefObject<DanmakuPluginSnapshot | null>;
  isSourceChangingRef: MutableRefObject<boolean>;
  sourceChangeOwnerRef: MutableRefObject<SourceChangeOwner | null>;
  isEpisodeChangingRef: MutableRefObject<boolean>;
  setAvailableSources: Dispatch<SetStateAction<SearchResult[]>>;
  setLoading: (value: boolean) => void;
  setIsVideoLoading: (value: boolean) => void;
  handleSourceChange: (
    source: string,
    id: string,
    title: string,
    options?: SourceChangeOptions,
  ) => Promise<void> | void;
  loadAvailableSources?: () => Promise<boolean>;
  ensureVideoSource: (video: HTMLVideoElement | null, url: string) => void;
  cleanupPlayer: () => void;
}

/** playerRuntimeSetup 所需的最小宿主能力 */
export interface PlayerRuntimeHost {
  currentSource: string;
  videoUrl: string;
  memoryPressure: PlayerMemoryPressure;
  artPlayerRef: MutableRefObject<PlayArtplayer | null>;
  externalDanmuEnabledRef: MutableRefObject<boolean>;
  setLoading: (value: boolean) => void;
  setIsVideoLoading: (value: boolean) => void;
  ensureVideoSource: (video: HTMLVideoElement | null, url: string) => void;
}

/** playerEventBindings 所需的最小宿主能力 */
export interface PlayerEventHost {
  currentSource: string;
  memoryPressure: PlayerMemoryPressure;
  artPlayerRef: MutableRefObject<PlayArtplayer | null>;
  detailRef: MutableRefObject<SearchResult | null>;
  currentEpisodeIndexRef: MutableRefObject<number>;
  resumeTimeRef: MutableRefObject<number | null>;
  externalDanmuEnabledRef: MutableRefObject<boolean>;
  loadExternalDanmuRef: MutableRefObject<
    (() => Promise<DanmakuItemLike[]>) | null
  >;
  lastSaveTimeRef: MutableRefObject<number>;
  lastVolumeRef: MutableRefObject<number>;
  lastPlaybackRateRef: MutableRefObject<number>;
  isSourceChangingRef: MutableRefObject<boolean>;
  isEpisodeChangingRef: MutableRefObject<boolean>;
  isSkipControllerTriggeredRef: MutableRefObject<boolean>;
  videoEndedHandledRef: MutableRefObject<boolean>;
  isRestoringFromRecordRef: MutableRefObject<boolean>;
  videoErrorHandlerRef: MutableRefObject<((e: Event) => void) | null>;
  setError: (message: string | null) => void;
  setIsVideoLoading: (value: boolean) => void;
  setCurrentEpisodeIndex: (index: number) => void;
  throttledTimeUpdate: (duration: number) => void;
  saveCurrentPlayProgress: (options?: {
    reason?:
      | 'interval'
      | 'pause'
      | 'episode'
      | 'visibility'
      | 'unload'
      | 'unmount'
      | 'manual';
    force?: boolean;
  }) => Promise<void> | void;
  requestWakeLock: () => Promise<void> | void;
  releaseWakeLock: () => Promise<void> | void;
  analytics: PlayerAnalyticsHandlers;
  ensureVideoSource: (video: HTMLVideoElement | null, url: string) => void;
}
