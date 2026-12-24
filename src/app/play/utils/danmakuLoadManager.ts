'use client';

import { applyDanmakuTimeOffset } from '@/lib/danmaku';
import { danmuItemKey } from '@/lib/danmu/comments';
import {
  hasEpisodeSplitMark,
  numberedVariantEpisode,
} from '@/lib/danmu/episode-match';
import { getDanmuLimit, sampleDanmuItems } from '@/lib/danmu/sampling';
import type { KlmDanmuLoadMetadata } from '@/lib/danmu/types';

import { renderDanmakuList } from './danmakuRenderer';
import {
  type ArtPlayerLike,
  createDanmakuRequest,
  type DanmakuExternalLoadResult,
  type DanmakuItemLike,
  type DanmakuRequest,
  type DanmakuRequestInput,
  fetchExternalDanmakuResult,
  throwIfDanmakuLoadAborted,
} from './danmakuRequest';
import {
  DANMU_CACHE_DURATION_SECONDS,
  DANMU_EMPTY_CACHE_DURATION_SECONDS,
  getDanmuCacheItem,
  setDanmuCacheItem,
} from './danmuCache';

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

type InFlightDanmakuLoad = {
  key: string;
  startedAt: number;
  promise: Promise<DanmakuItemLike[]>;
  controller: AbortController | null;
  token: object;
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
