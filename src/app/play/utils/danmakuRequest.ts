'use client';

import { numberedVariantEpisode } from '@/lib/danmu/episode-match';
import { isSupportedDanmuPlatformUrl } from '@/lib/danmu/platform-url';
import { getDanmuLimit, REDUCED_DANMU_LIMIT } from '@/lib/danmu/sampling';
import type { KlmDanmuLoadMetadata } from '@/lib/danmu/types';

export type DanmakuItemLike = {
  text?: string;
  time?: number;
  [key: string]: unknown;
};

export type DanmakuPluginLike = {
  isHide?: boolean;
  isStop?: boolean;
  option?: unknown;
  config?: (option: Record<string, unknown>) => unknown;
  mount?: (target: unknown) => void;
  reset?: () => void;
  load?: (danmaku?: DanmakuItemLike[]) => unknown;
  show?: () => void;
  hide?: () => void;
  emit?: (danmaku: DanmakuItemLike) => Promise<void> | void;
};

export type ArtPlayerLike = {
  title?: string;
  currentTime?: number;
  duration?: number;
  paused?: boolean;
  playing?: boolean;
  volume?: number;
  fullscreen?: boolean;
  video?: HTMLVideoElement;
  $video?: HTMLVideoElement;
  notice?: {
    show: string;
  };
  setting?: {
    update?: (option: Record<string, unknown>) => void;
  };
  template?: {
    $player: HTMLElement;
  };
  plugins?: {
    artplayerPluginDanmuku?: DanmakuPluginLike;
  };
  emit?: (event: string, ...args: unknown[]) => void;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  off?: (event: string, listener: (...args: unknown[]) => void) => void;
  toggle?: () => void;
  destroy?: (removeHtml?: boolean) => void;
  __uiEnhancementsCleanup?: () => void;
};

export type DanmakuRequestInput = {
  manualEpisodeId?: string;
  enabled: boolean;
  videoTitle?: string;
  videoYear?: string;
  videoDoubanId?: number | null;
  videoUrl?: string;
  episodeIndex: number;
  episodeOffset: number;
  /** 本地集名（如「第20261022期沉浸版」），供服务端综艺智能匹配 */
  episodeTitle?: string;
  /** 本地集名在同版式（沉浸版/加更等）内的序数，从 1 起 */
  variantEpisode?: number;
  /** 单集电影标记：避免 match 强拼集号错配成电视剧 */
  isMovie?: boolean;
  source?: string;
  allowRemoteCache?: boolean;
  reducedDensity?: boolean;
};

export type DanmakuRequest = {
  key: string;
  episode: number;
  params: URLSearchParams;
  source?: string;
  allowRemoteCache: boolean;
};

export type DanmakuExternalLoadResult = {
  danmu: DanmakuItemLike[];
  metadata?: KlmDanmuLoadMetadata;
};

export function throwIfDanmakuLoadAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return;

  if (typeof DOMException !== 'undefined') {
    throw new DOMException('弹幕请求已取消', 'AbortError');
  }

  const error = new Error('弹幕请求已取消');
  error.name = 'AbortError';
  throw error;
}

export function isDanmakuAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function getDanmakuPlugin(art: ArtPlayerLike | null | undefined) {
  return art?.plugins?.artplayerPluginDanmuku;
}

export function createDanmakuRequest(
  input: DanmakuRequestInput,
): DanmakuRequest | null {
  if (!input.enabled) return null;

  const episode = input.episodeIndex + 1 + input.episodeOffset;
  const params = new URLSearchParams();
  if (input.manualEpisodeId)
    params.set('manual_episode_id', input.manualEpisodeId);

  if (input.videoDoubanId && input.videoDoubanId > 0) {
    params.set('douban_id', String(input.videoDoubanId));
  }
  if (input.videoTitle) {
    params.set('title', input.videoTitle);
  }
  if (input.videoYear) {
    params.set('year', input.videoYear);
  }
  const hasSupportedPlatformUrl =
    Boolean(input.videoUrl) &&
    isSupportedDanmuPlatformUrl(input.videoUrl || '');
  if (hasSupportedPlatformUrl && input.videoUrl) {
    params.set('video_url', input.videoUrl);
  }
  const trimmedEpisodeTitle = input.episodeTitle?.trim();
  if (trimmedEpisodeTitle) {
    params.set('episode_title', trimmedEpisodeTitle.slice(0, 100));
  }
  const variantNumber = numberedVariantEpisode(
    trimmedEpisodeTitle || '',
    input.videoYear,
  );
  const variantEpisode = variantNumber ?? input.variantEpisode;
  if (variantEpisode && variantEpisode > 0) {
    params.set('variant_episode', String(variantEpisode));
  }
  if (input.isMovie) {
    params.set('is_movie', 'true');
  } else if (episode > 0) {
    params.set('episode', String(episode));
  }

  if (!params.toString()) return null;

  // 仅当未手动选集时保留片名/年份/豆瓣/集名维度的缓存键；
  // 不把普通播放源 .m3u8 地址编入缓存键，确保换源可复用同片弹幕缓存。
  const keyParts = [
    input.videoTitle || '',
    input.videoYear || '',
    input.videoDoubanId || '',
    episode,
  ];
  if (input.manualEpisodeId) {
    keyParts.push(`manual:${input.manualEpisodeId}`);
  } else {
    if (hasSupportedPlatformUrl && input.videoUrl) {
      keyParts.push(input.videoUrl);
    }
    if (trimmedEpisodeTitle) {
      keyParts.push(trimmedEpisodeTitle.slice(0, 100));
    }
    if (variantEpisode && variantEpisode > 0) {
      // 带期号的衍生版使用独立标记，跳过旧算法可能错绑的非空缓存。
      keyParts.push(
        variantNumber ? `issue:${variantNumber}` : `v:${variantEpisode}`,
      );
    }
  }

  if (input.reducedDensity) {
    params.set('limit', String(REDUCED_DANMU_LIMIT));
    keyParts.push('limit:' + REDUCED_DANMU_LIMIT);
  }

  return {
    // 旧缓存可能把新版颜色解析成白色，更新格式后重新获取一次。
    key: `v3:${keyParts.join('_')}`,
    episode,
    params,
    source: input.source,
    allowRemoteCache: input.allowRemoteCache !== false,
  };
}

export async function fetchExternalDanmakuResult(
  request: DanmakuRequest,
  options: {
    signal?: AbortSignal;
    segmentStart?: number;
    segmentMode?: boolean;
  } = {},
): Promise<DanmakuExternalLoadResult> {
  const manualId = request.params.get('manual_episode_id');
  const params = manualId
    ? new URLSearchParams({ action: 'comment', id: manualId })
    : new URLSearchParams(request.params);
  if (manualId && request.params.has('limit'))
    params.set('limit', String(getDanmuLimit(request.params)));
  if (options.segmentStart !== undefined) {
    params.set('segment_start', String(options.segmentStart));
  } else if (!manualId && options.segmentMode) {
    params.set('segmentflag', 'true');
  }
  const url = (manualId ? '/api/danmaku?' : '/api/danmu-external?') + params;
  const response = await fetch(url, {
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error(`弹幕 API 请求失败: ${response.status}`);
  }

  const data = await response.json();
  return {
    danmu: Array.isArray(data?.danmu) ? data.danmu : [],
    metadata: data?.metadata,
  };
}

export async function fetchExternalDanmaku(
  request: DanmakuRequest,
  options: { signal?: AbortSignal } = {},
): Promise<DanmakuItemLike[]> {
  return (await fetchExternalDanmakuResult(request, options)).danmu;
}
