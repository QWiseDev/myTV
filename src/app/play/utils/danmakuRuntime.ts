'use client';

import {
  applyDanmakuTimeOffset,
  matchesDanmakuFilters,
  readDanmakuFilters,
} from '@/lib/danmaku';
import { danmuItemKey } from '@/lib/danmu/comments';
import {
  hasEpisodeSplitMark,
  numberedVariantEpisode,
} from '@/lib/danmu/episode-match';
import { isSupportedDanmuPlatformUrl } from '@/lib/danmu/platform-url';
import {
  getDanmuLimit,
  REDUCED_DANMU_LIMIT,
  sampleDanmuItems,
} from '@/lib/danmu/sampling';
import type { KlmDanmuLoadMetadata } from '@/lib/danmu/types';

import {
  getDanmakuVisibilityHint,
  resetDanmakuConfigInStorage,
} from './danmakuConfig';
import {
  DANMU_CACHE_DURATION_SECONDS,
  DANMU_EMPTY_CACHE_DURATION_SECONDS,
  getDanmuCacheItem,
  setDanmuCacheItem,
} from './danmuCache';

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

type DanmakuExternalLoadResult = {
  danmu: DanmakuItemLike[];
  metadata?: KlmDanmuLoadMetadata;
};

type DanmakuSegmentSession = {
  request: DanmakuRequest;
  items: DanmakuItemLike[];
  metadata: KlmDanmuLoadMetadata;
  limit: number;
  scale: number;
  loaded: Set<number>;
  pending?: { start: number; controller: AbortController };
  retryAfter: Map<number, number>;
};

const SEGMENT_RETRY_DELAY_MS = 10_000;
const MAX_DURATION_DRIFT_RATIO = 0.05;

function danmakuScale(source?: number, playback?: number) {
  if (
    !source ||
    !playback ||
    !Number.isFinite(source) ||
    !Number.isFinite(playback) ||
    source <= 0 ||
    playback <= 0
  )
    return 1;
  // 忽略秒级取整和版本差异过大的片源，避免把上下集或带长广告的版本强行拉伸。
  const difference = Math.abs(playback - source);
  return difference > 1 && difference <= source * MAX_DURATION_DRIFT_RATIO
    ? playback / source
    : 1;
}

function displayItems(
  session: DanmakuSegmentSession,
  items = session.items,
  timeOffsetSeconds = 0,
) {
  const scaled =
    session.scale === 1
      ? items
      : items.map((item) => ({
          ...item,
          time: (item.time ?? 0) * session.scale,
        }));
  return applyDanmakuTimeOffset(scaled, timeOffsetSeconds);
}

function sampleAtMost(items: DanmakuItemLike[], limit: number) {
  return limit < 2
    ? items.slice(0, Math.max(0, limit))
    : sampleDanmuItems(items, limit);
}

function sampleSegmentBatch(
  items: DanmakuItemLike[],
  { segments, loadedSegments }: KlmDanmuLoadMetadata,
  limit: number,
) {
  if (!segments?.length || !loadedSegments?.length)
    return sampleDanmuItems(items, limit);

  // 分片共享整集的条数预算，续载时无需重新取样已经提交给播放器的弹幕。
  const perSegment = Math.floor(limit / segments.length);
  const extra = limit % segments.length;
  const budget = segments.reduce(
    (total, part, index) =>
      loadedSegments.includes(part.start)
        ? total + perSegment + Number(index < extra)
        : total,
    0,
  );
  return sampleAtMost(items, budget);
}

type InFlightDanmakuLoad = {
  key: string;
  startedAt: number;
  promise: Promise<DanmakuItemLike[]>;
  controller: AbortController | null;
  token: object;
};

function throwIfDanmakuLoadAborted(signal?: AbortSignal) {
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

async function fetchExternalDanmakuResult(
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

function newDanmakuItems(
  previous: DanmakuItemLike[],
  next: DanmakuItemLike[],
): DanmakuItemLike[] {
  const seen = new Set(previous.map(danmuItemKey));
  return next.filter((item) => {
    const key = danmuItemKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export class DanmakuLoadManager {
  private inFlight: InFlightDanmakuLoad | null = null;
  private session: DanmakuSegmentSession | null = null;
  private detachPlayback: (() => void) | null = null;

  constructor(
    private readonly now: () => number = Date.now,
    // 服务端弹幕链路（豆瓣提链 → danmu_api 抓爱奇艺弹幕）暖缓存也要 9~15s，
    // 冷缓存会超过 15s；超时中止后客户端不写缓存，下次还得重付全程，
    // 表现为弹幕一直加载不出来。放宽到 30s 与服务端 iqiyi 抓取上限对齐。
    private readonly timeoutMs = 30000,
  ) {}

  reset() {
    this.inFlight?.controller?.abort();
    this.inFlight = null;
    this.detachPlayback?.();
    this.detachPlayback = null;
    this.session = null;
  }

  get activeKey() {
    return this.inFlight?.key ?? this.session?.request.key ?? '';
  }

  private saveSession(
    request: DanmakuRequest,
    result: DanmakuExternalLoadResult,
  ) {
    const { metadata } = result;
    if (!metadata?.videoDuration && !metadata?.partial) return;
    const params = new URLSearchParams();
    // 锁定首次匹配的剧集或平台链接，续载不再重新搜索、打分或解析豆瓣。
    if (metadata.episodeId) params.set('episode_id', metadata.episodeId);
    else if (metadata.videoUrl) params.set('video_url', metadata.videoUrl);
    const limit = getDanmuLimit(request.params);
    if (request.params.has('limit')) params.set('limit', String(limit));
    this.session = {
      request: { ...request, params },
      items: sampleSegmentBatch(result.danmu, metadata, limit),
      metadata,
      limit,
      loaded: new Set(metadata.loadedSegments),
      retryAfter: new Map(),
      scale: 1,
    };
  }

  watchPlayback(
    art: ArtPlayerLike,
    isCurrent: () => boolean,
    getTimeOffset: () => number = () => 0,
  ) {
    const session = this.session;
    if (!session) return;
    this.detachPlayback?.();
    const active = () => this.session === session && isCurrent();
    const refreshScale = () => {
      if (!active()) return;
      const scale = danmakuScale(session.metadata.videoDuration, art.duration);
      if (scale === session.scale) return;
      session.scale = scale;
      renderDanmakuList(
        art,
        displayItems(session, session.items, getTimeOffset()),
        {
          preserveHidden: true,
        },
      );
    };
    const update = () => {
      if (!active() || !session.metadata.partial) return;
      this.loadSegmentForTime(
        session,
        (art.currentTime ?? 0) / session.scale,
        (items) => {
          if (active())
            renderDanmakuList(
              art,
              displayItems(session, items, getTimeOffset()),
              {
                append: true,
              },
            );
        },
      );
    };
    const seeked = () => {
      refreshScale();
      update();
    };
    const durationChanged = () => {
      // 播放中 HLS 可能更新片长。下次跳转时再校准，避免打断屏幕上的弹幕。
      if ((art.currentTime ?? 0) === 0) refreshScale();
    };
    const detach = () => {
      art.off?.('video:timeupdate', update);
      art.off?.('video:seeked', seeked);
      art.off?.('video:durationchange', durationChanged);
      art.off?.('destroy', detach);
      session.pending?.controller.abort();
      session.pending = undefined;
      if (this.detachPlayback === detach) this.detachPlayback = null;
    };
    this.detachPlayback = detach;
    art.on?.('video:timeupdate', update);
    art.on?.('video:seeked', seeked);
    art.on?.('video:durationchange', durationChanged);
    art.on?.('destroy', detach);
    session.scale = danmakuScale(session.metadata.videoDuration, art.duration);
    update(); // 续播或暂停时也应立即定位到当前分片。
    return displayItems(session, session.items, getTimeOffset());
  }

  private loadSegmentForTime(
    session: DanmakuSegmentSession,
    time: number,
    append: (items: DanmakuItemLike[]) => void,
  ) {
    const segments = session.metadata.segments;
    if (!segments?.length || !Number.isFinite(time) || time < 0) return;
    const index = segments.findIndex((part) => time < part.end);
    const current = segments[index];
    const next = segments[index + 1];
    // 拖动后先补当前位置，正常播放只预取下一段。高频 timeupdate 共享一个请求。
    const target =
      current && (session.loaded.has(current.start) ? next : current);
    const pending = session.pending;
    if (pending) {
      if (pending.start === target?.start) return;
      pending.controller.abort();
      session.pending = undefined;
    }
    if (
      !target ||
      session.loaded.has(target.start) ||
      (session.retryAfter.get(target.start) ?? 0) > this.now()
    )
      return;
    const start = target.start;
    const controller = new AbortController();
    session.pending = { start, controller };
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      this.timeoutMs,
    );
    void fetchExternalDanmakuResult(session.request, {
      signal: controller.signal,
      segmentStart: start,
    })
      .then((result) => {
        throwIfDanmakuLoadAborted(controller.signal);
        if (this.session !== session) return;
        let nextItems: DanmakuItemLike[];
        if (!result.metadata?.partial) {
          // 分片缓存失效后，上游可能直接返回整集缓存。
          if (!result.danmu.length) throw new Error('未返回弹幕分片');
          const loaded = segments.filter((part) =>
            session.loaded.has(part.start),
          );
          const remaining = result.danmu.filter(
            ({ time = 0 }) =>
              !loaded.some((part) => time >= part.start && time < part.end),
          );
          nextItems = sampleAtMost(
            remaining,
            session.limit - session.items.length,
          );
          session.metadata = {
            videoDuration:
              result.metadata?.videoDuration ?? session.metadata.videoDuration,
          };
        } else {
          if (!result.metadata.loadedSegments?.includes(start))
            throw new Error('弹幕分片不匹配');
          session.loaded.add(start);
          session.retryAfter.delete(start);
          nextItems = sampleSegmentBatch(
            result.danmu,
            { segments, loadedSegments: [start] },
            session.limit,
          );
        }
        const additions = newDanmakuItems(session.items, nextItems);
        if (additions.length === 0) return;
        session.items = [...session.items, ...additions].sort(
          (a, b) => (a.time ?? 0) - (b.time ?? 0),
        );
        append(additions);
      })
      .catch(() => {
        if (
          this.session === session &&
          session.pending?.controller === controller
        ) {
          session.retryAfter.set(start, this.now() + SEGMENT_RETRY_DELAY_MS);
        }
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if (session.pending?.controller === controller)
          session.pending = undefined;
      });
  }

  async load(input: DanmakuRequestInput): Promise<DanmakuItemLike[]> {
    const request = createDanmakuRequest(input);
    if (!request) {
      this.reset();
      return [];
    }

    const now = this.now();
    const hasFreshInFlight =
      this.inFlight &&
      this.inFlight.key === request.key &&
      now - this.inFlight.startedAt < this.timeoutMs;

    if (hasFreshInFlight && this.inFlight) {
      return this.inFlight.promise;
    }

    // 播放器 ready、切集调度与过滤设置可能对同一集重复触发加载。
    const session = this.session;
    if (
      session?.request.key === request.key &&
      session.request.source === request.source
    ) {
      return session.items;
    }

    this.reset();

    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const token = {};
    const promise = this.loadByRequest(request, controller).finally(() => {
      if (this.inFlight?.token === token) {
        this.inFlight = null;
      }
    });

    this.inFlight = {
      key: request.key,
      startedAt: now,
      promise,
      controller,
      token,
    };

    return promise;
  }

  private async loadByRequest(
    request: DanmakuRequest,
    controller: AbortController | null,
  ): Promise<DanmakuItemLike[]> {
    const signal = controller?.signal;
    const cached = await getDanmuCacheItem(request.key, {
      allowRemote: request.allowRemoteCache,
    });
    throwIfDanmakuLoadAborted(signal);
    const now = this.now();

    // 分段和衍生版的上游匹配可能暂时失败，重新打开弹幕时允许立即重试。
    const label = request.params.get('episode_title') || '';
    const retryEmpty =
      !request.params.has('manual_episode_id') &&
      (hasEpisodeSplitMark(label) ||
        Boolean(numberedVariantEpisode(label, request.params.get('year'))));
    const cacheTtl =
      cached && cached.data.length > 0
        ? DANMU_CACHE_DURATION_SECONDS
        : DANMU_EMPTY_CACHE_DURATION_SECONDS;

    if (
      cached &&
      (cached.data.length || !retryEmpty) &&
      now - cached.timestamp < cacheTtl * 1000
    ) {
      this.saveSession(request, {
        danmu: cached.data,
        metadata: { videoDuration: cached.videoDuration },
      });
      return cached.data;
    }

    let timedOut = false;
    const timeoutId = controller
      ? window.setTimeout(() => {
          if (controller.signal.aborted) return;
          timedOut = true;
          controller.abort();
        }, this.timeoutMs)
      : null;

    try {
      let result = await fetchExternalDanmakuResult(request, {
        signal,
        segmentMode: true,
      });
      throwIfDanmakuLoadAborted(signal);
      // 上游偶尔会快速返回空列表。仅在至少剩余一半加载时间时补查一次，共用取消信号。
      if (
        retryEmpty &&
        !result.metadata?.partial &&
        result.danmu.length === 0 &&
        this.now() - now < this.timeoutMs / 2
      ) {
        result = await fetchExternalDanmakuResult(request, {
          signal,
          segmentMode: true,
        });
        throwIfDanmakuLoadAborted(signal);
      }
      // 分片初次结果只写入当前播放会话，避免缓存前两段后误认为整集已加载。
      if (!result.metadata?.partial && (result.danmu.length || !retryEmpty)) {
        if (result.metadata?.videoDuration) {
          await setDanmuCacheItem(
            request.key,
            result.danmu,
            result.metadata.videoDuration,
          );
        } else {
          await setDanmuCacheItem(request.key, result.danmu);
        }
      }
      throwIfDanmakuLoadAborted(signal);
      this.saveSession(request, result);
      return this.session?.items ?? result.danmu;
    } catch (error) {
      if (timedOut) throw new Error('弹幕加载超时，请重试', { cause: error });
      throw error;
    } finally {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    }
  }
}

export function createDanmakuLoadManager() {
  return new DanmakuLoadManager();
}

type DanmakuQueueUpdate = { items: DanmakuItemLike[]; append: boolean };

// v5 的无参 load() 会清空屏幕，分片续载使用 load(list) 追加。
// 插件逐条异步写入，同一实例串行处理，新的整集替换可以覆盖尚未执行的更新。
const danmakuQueueUpdates = new WeakMap<
  DanmakuPluginLike,
  { next?: DanmakuQueueUpdate }
>();

function updateDanmakuQueue(
  art: ArtPlayerLike | null | undefined,
  plugin: DanmakuPluginLike,
  list: DanmakuItemLike[],
  append = false,
) {
  const active = danmakuQueueUpdates.get(plugin);
  if (active) {
    if (append && active.next) {
      active.next.items = [...active.next.items, ...list];
    } else {
      active.next = { items: list, append };
    }
    return;
  }
  const job: { next?: DanmakuQueueUpdate } = { next: { items: list, append } };
  danmakuQueueUpdates.set(plugin, job);
  void (async () => {
    while (job.next) {
      const update = job.next;
      job.next = undefined;
      try {
        if (update.append) {
          await plugin.load?.(update.items);
        } else {
          plugin.config?.({ danmuku: update.items });
          await plugin.load?.();
        }
      } catch (error) {
        if (!job.next) showDanmakuErrorNotice(art, error);
      }
    }
    danmakuQueueUpdates.delete(plugin);
  })();
}

export function clearDanmakuDisplay(
  art: ArtPlayerLike | null | undefined,
  options: { hide?: boolean } = {},
) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin) return false;

  updateDanmakuQueue(art, plugin, []);

  if (options.hide) {
    plugin.hide?.();
  }

  return true;
}

export function renderDanmakuList(
  art: ArtPlayerLike | null | undefined,
  danmaku: DanmakuItemLike[],
  options: {
    preserveHidden?: boolean;
    showNotice?: boolean;
    append?: boolean;
  } = {},
) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin) return false;

  const wasHidden = Boolean(plugin.isHide);
  const filters = readDanmakuFilters();
  // 插件会给传入对象写入默认时间和样式，保留会话中的原始时间和去重键。
  const visibleDanmaku = danmaku
    .filter((item) => matchesDanmakuFilters(item, filters))
    .map((item) => ({ ...item }));
  if (!options.append || visibleDanmaku.length) {
    updateDanmakuQueue(art, plugin, visibleDanmaku, options.append);
  }

  if (!options.append && (!options.preserveHidden || !wasHidden)) {
    plugin.show?.();
  }

  if (options.showNotice) {
    showDanmakuLoadNotice(art, visibleDanmaku.length);
  }

  return true;
}

export function showDanmakuLoadNotice(
  art: ArtPlayerLike | null | undefined,
  count: number,
) {
  if (!art?.notice) return;
  if (count <= 0) {
    art.notice.show = '暂无弹幕数据';
    return;
  }
  const pluginOption = getDanmakuPlugin(art)?.option as
    | { modes?: unknown; opacity?: unknown }
    | undefined;
  const visibilityHint = getDanmakuVisibilityHint(pluginOption);
  art.notice.show = visibilityHint
    ? `已加载 ${count} 条弹幕（${visibilityHint}）`
    : `已加载 ${count} 条弹幕`;
}

export function resetDanmakuDisplaySettings(
  art: ArtPlayerLike | null | undefined,
  options: { preserveHidden?: boolean } = {},
) {
  const defaults = resetDanmakuConfigInStorage();
  const plugin = getDanmakuPlugin(art);
  if (!plugin) return defaults;

  const visible = options.preserveHidden ? false : defaults.visible;
  plugin.config?.({
    ...defaults,
    visible,
  });

  // artplayer-plugin-danmuku 的 Setting 不监听 config 事件，调用 mount 触发 Setting.reset()
  // 同步刷新控制栏滑块与 $player.dataset.danmukuMode0/1/2
  const mountTarget = (plugin.option as { mount?: unknown } | undefined)?.mount;
  if (mountTarget && typeof plugin.mount === 'function') {
    try {
      plugin.mount(mountTarget);
    } catch {
      /* 挂载点未就绪时由下方 dataset 兜底 */
    }
  }

  const playerEl = art?.template?.$player;
  if (playerEl?.dataset) {
    playerEl.dataset.danmukuVisible = String(visible);
    playerEl.dataset.danmukuMode0 = 'true';
    playerEl.dataset.danmukuMode1 = 'true';
    playerEl.dataset.danmukuMode2 = 'true';
    playerEl.dataset.danmukuAntiOverlap = String(defaults.antiOverlap);
    playerEl.dataset.danmukuSyncVideo = String(defaults.synchronousPlayback);
  }

  if (visible && art?.playing && plugin.isStop !== false) {
    art.emit?.('video:playing');
  }

  return defaults;
}

export function showDanmakuErrorNotice(
  art: ArtPlayerLike | null | undefined,
  error: unknown,
) {
  if (!art?.notice) return;
  const message = error instanceof Error ? error.message : String(error);
  art.notice.show = `弹幕加载失败: ${message}`;
}

export function resetDanmakuTimeline(art: ArtPlayerLike | null | undefined) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin || plugin.isHide) return;

  plugin.reset?.();

  // 仅当插件处于停止状态（或状态未知）时重新拉起，避免重复 emit('video:playing') 叠加 rAF 循环
  if (art?.playing && plugin.isStop !== false) {
    art.emit?.('video:playing');
  }
}

export function recoverStoppedDanmaku(
  art: ArtPlayerLike | null | undefined,
  now = Date.now(),
  lastRecoverAt = 0,
  minInterval = 1000,
) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin || plugin.isHide || !plugin.isStop || !art?.playing) {
    return lastRecoverAt;
  }

  if (now - lastRecoverAt < minInterval) {
    return lastRecoverAt;
  }

  art.emit?.('video:playing');
  return now;
}
