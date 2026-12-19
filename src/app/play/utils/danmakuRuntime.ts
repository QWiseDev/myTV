'use client';

import { matchesDanmakuFilters, readDanmakuFilters } from '@/lib/danmaku';
import {
  hasEpisodeSplitMark,
  numberedVariantEpisode,
} from '@/lib/danmu/episode-match';
import { isSupportedDanmuPlatformUrl } from '@/lib/danmu/platform-url';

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
  source?: string;
  allowRemoteCache?: boolean;
};

export type DanmakuRequest = {
  key: string;
  episode: number;
  params: URLSearchParams;
  source?: string;
  allowRemoteCache: boolean;
};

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
  if (episode > 0) {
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

  return {
    key: `v2:${keyParts.join('_')}`,
    episode,
    params,
    source: input.source,
    allowRemoteCache: input.allowRemoteCache !== false,
  };
}

export async function fetchExternalDanmaku(
  request: DanmakuRequest,
  options: { signal?: AbortSignal } = {},
): Promise<DanmakuItemLike[]> {
  const manualId = request.params.get('manual_episode_id');
  const url = manualId
    ? `/api/danmaku?${new URLSearchParams({ action: 'comment', id: manualId })}`
    : `/api/danmu-external?${request.params}`;
  const response = await fetch(url, {
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error(`弹幕 API 请求失败: ${response.status}`);
  }

  const data = await response.json();
  return Array.isArray(data?.danmu) ? data.danmu : [];
}

export class DanmakuLoadManager {
  private inFlight: InFlightDanmakuLoad | null = null;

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
  }

  get activeKey() {
    return this.inFlight?.key || '';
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
      let danmaku = await fetchExternalDanmaku(request, { signal });
      throwIfDanmakuLoadAborted(signal);
      // 上游偶尔会快速返回空列表。仅在至少剩余一半加载时间时补查一次，共用取消信号。
      if (
        retryEmpty &&
        danmaku.length === 0 &&
        this.now() - now < this.timeoutMs / 2
      ) {
        danmaku = await fetchExternalDanmaku(request, { signal });
        throwIfDanmakuLoadAborted(signal);
      }
      if (danmaku.length || !retryEmpty) {
        await setDanmuCacheItem(request.key, danmaku);
      }
      throwIfDanmakuLoadAborted(signal);
      return danmaku;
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

// v5 的 load(list) 追加，reset() 只重置时间线。先更新数据源再无参 load() 才会替换队列。
// load() 会逐条异步写入；同一插件一次只执行一次替换，等待期间只保留最新列表。
const queueReplacements = new WeakMap<
  DanmakuPluginLike,
  { next?: DanmakuItemLike[] }
>();

function replaceDanmakuQueue(
  art: ArtPlayerLike | null | undefined,
  plugin: DanmakuPluginLike,
  list: DanmakuItemLike[],
) {
  const active = queueReplacements.get(plugin);
  if (active) {
    active.next = list;
    return;
  }
  const job: { next?: DanmakuItemLike[] } = { next: list };
  queueReplacements.set(plugin, job);
  void (async () => {
    while (job.next) {
      const danmuku = job.next;
      job.next = undefined;
      try {
        plugin.config?.({ danmuku });
        await plugin.load?.();
      } catch (error) {
        if (!job.next) showDanmakuErrorNotice(art, error);
      }
    }
    queueReplacements.delete(plugin);
  })();
}

export function clearDanmakuDisplay(
  art: ArtPlayerLike | null | undefined,
  options: { hide?: boolean } = {},
) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin) return false;

  replaceDanmakuQueue(art, plugin, []);

  if (options.hide) {
    plugin.hide?.();
  }

  return true;
}

export function renderDanmakuList(
  art: ArtPlayerLike | null | undefined,
  danmaku: DanmakuItemLike[],
  options: { preserveHidden?: boolean; showNotice?: boolean } = {},
) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin) return false;

  const wasHidden = Boolean(plugin.isHide);
  const filters = readDanmakuFilters();
  const visibleDanmaku = danmaku.filter((item) =>
    matchesDanmakuFilters(item, filters),
  );
  replaceDanmakuQueue(art, plugin, visibleDanmaku);

  if (!options.preserveHidden || !wasHidden) {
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
