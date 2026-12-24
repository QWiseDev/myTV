import { filterAdsFromM3U8, filterAdsFromM3U8Async } from '@/lib/ad-filter';
import { appendSourceFragmentParam } from '@/lib/media/fragment-url-params';

import { parseSpeedToKBps } from './helpers';

export interface ProbeHlsLoaderContext {
  type?: string;
  url?: string;
}

export interface ProbeHlsLoaderResponse {
  data?: unknown;
  url?: string;
}

export interface ProbeHlsLoaderCallbacks {
  onSuccess?: (
    response: ProbeHlsLoaderResponse,
    stats: unknown,
    context: ProbeHlsLoaderContext,
    networkDetails: unknown,
  ) => void;
}

export interface ProbeHlsLoaderInstance {
  load: (
    context: ProbeHlsLoaderContext,
    config: unknown,
    callbacks: ProbeHlsLoaderCallbacks,
  ) => void;
}

export type ProbeHlsLoaderConstructor = new (
  config: unknown,
) => ProbeHlsLoaderInstance;

export interface ProbeHlsPlaybackConfig {
  debug: boolean;
  enableWorker: boolean;
  lowLatencyMode: boolean;
  startLevel: number;
  maxBufferLength: number;
  backBufferLength: number;
  maxBufferSize: number;
  loader: ProbeHlsLoaderConstructor;
}

export interface ProbeHlsConstructorLike {
  DefaultConfig: { loader: unknown };
  Events: {
    MANIFEST_LOADED: string;
    MANIFEST_PARSED: string;
    FRAG_LOADED: string;
    ERROR: string;
  };
  new (config: ProbeHlsPlaybackConfig): {
    on: (event: string, cb: (evt: unknown, data: unknown) => void) => void;
    loadSource: (url: string) => void;
    attachMedia: (video: HTMLVideoElement) => void;
    startLoad: (startPosition?: number) => void;
    destroy: () => void;
  };
}

export interface ProbeSpeedMeasurementLike {
  speed: string;
  bytes: number;
  timedOut?: boolean;
  reachable?: boolean;
}

/** 创建离屏 `<video>` 用于无干扰探测播放能力 */
export function createOffscreenProbeVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.crossOrigin = 'anonymous';
  video.style.position = 'absolute';
  video.style.left = '-9999px';
  video.style.top = '-9999px';
  video.style.width = '1px';
  video.style.height = '1px';
  video.style.opacity = '0';
  document.body.appendChild(video);
  return video;
}

/** 清理离屏 `<video>` 元素及其媒体占用 */
export function teardownOffscreenProbeVideo(
  video: HTMLVideoElement,
  clearSrc = true,
): void {
  try {
    video.pause();
    if (clearSrc) {
      video.removeAttribute('src');
      video.load();
    }
  } catch {
    // ignore
  }
  try {
    video.remove();
  } catch {
    // ignore
  }
}

/** 将 HTMLMediaElement.error 映射为可读的探测错误文案 */
export function getProbeMediaErrorMessage(
  mediaError: MediaError | null,
): string {
  const code = mediaError?.code || 0;
  const messageMap: Record<number, string> = {
    1: '加载被用户中止',
    2: '网络错误（可能受地区/代理或跨域限制）',
    3: '解码失败，可能格式不受支持',
    4: '资源不可用（可能受地区/代理或跨域限制）',
  };
  return messageMap[code] || '播放失败（可能受地区/代理或跨域限制）';
}

/**
 * 构建探测用 HLS Loader：为分片追加防盗链参数、捕获首个媒体分片地址，
 * 并按与主播放器一致的口径过滤 M3U8 广告切片。
 */
export function createProbeHlsLoader(
  BaseLoader: ProbeHlsLoaderConstructor,
  options: {
    sourceUrl: string;
    sourceKey?: string;
    adFilterType?: string;
    blockAdEnabled: boolean;
    customAdFilterCode: string;
    isAborted: () => boolean;
    isLikelyHlsUrl: (url: string) => boolean;
    pickFirstMediaSegment: (
      manifestText: string,
      baseUrl: string,
    ) => string | null;
    onSegmentUrlCaptured: (segmentUrl: string, overwrite?: boolean) => void;
  },
): ProbeHlsLoaderConstructor {
  return class CustomHlsJsLoader extends BaseLoader {
    constructor(config: unknown) {
      super(config);
      const originalLoad = this.load.bind(this);
      this.load = (
        context: ProbeHlsLoaderContext,
        conf: unknown,
        callbacks: ProbeHlsLoaderCallbacks,
      ) => {
        if (
          (context.type === 'media-fragment' || context.type === 'fragment') &&
          typeof context.url === 'string'
        ) {
          options.onSegmentUrlCaptured(context.url, false);
          context.url = appendSourceFragmentParam(
            options.sourceKey,
            context.url,
          );
        }

        const originalOnSuccess = callbacks.onSuccess;
        if (typeof originalOnSuccess === 'function') {
          callbacks.onSuccess = (response, stats, ctx, networkDetails) => {
            if (
              (context.type === 'manifest' || context.type === 'level') &&
              typeof response?.data === 'string'
            ) {
              const recordFirstSegment = (manifestText: string) => {
                response.data = manifestText;
                const manifestBase =
                  response.url ||
                  (typeof context.url === 'string'
                    ? context.url
                    : options.sourceUrl);
                const firstSeg = options.pickFirstMediaSegment(
                  manifestText,
                  manifestBase,
                );
                if (firstSeg && !options.isLikelyHlsUrl(firstSeg)) {
                  options.onSegmentUrlCaptured(firstSeg, true);
                }
              };

              if (!options.blockAdEnabled) {
                recordFirstSegment(response.data);
                return originalOnSuccess(response, stats, ctx, networkDetails);
              }

              const resolvedBaseUrl = response.url || ctx.url;
              const trimmedCustom = options.customAdFilterCode.trim();
              if (!trimmedCustom) {
                recordFirstSegment(
                  filterAdsFromM3U8(response.data, {
                    type: options.adFilterType,
                    baseUrl: resolvedBaseUrl,
                  }),
                );
                return originalOnSuccess(response, stats, ctx, networkDetails);
              }

              const rawManifest = response.data;
              void filterAdsFromM3U8Async(rawManifest, {
                type: options.adFilterType,
                baseUrl: resolvedBaseUrl,
                customCode: trimmedCustom,
              })
                .then((filtered) => {
                  if (options.isAborted()) return;
                  recordFirstSegment(filtered);
                  originalOnSuccess(response, stats, ctx, networkDetails);
                })
                .catch(() => {
                  if (options.isAborted()) return;
                  recordFirstSegment(
                    filterAdsFromM3U8(rawManifest, {
                      type: options.adFilterType,
                      baseUrl: resolvedBaseUrl,
                    }),
                  );
                  originalOnSuccess(response, stats, ctx, networkDetails);
                });
              return;
            }
            return originalOnSuccess(response, stats, ctx, networkDetails);
          };
        }

        return originalLoad(context, conf, callbacks);
      };
    }
  };
}

/** 挂载并启动 HLS 探测实例，回传 ping TTFB、声明分辨率、首分片事件与致命错误 */
export function attachHlsProbeSession(params: {
  HlsCtor: ProbeHlsConstructorLike;
  video: HTMLVideoElement;
  url: string;
  sourceKey?: string;
  adFilterType?: string;
  blockAdEnabled: boolean;
  customAdFilterCode: string;
  isAborted: () => boolean;
  isLikelyHlsUrl: (url: string) => boolean;
  pickFirstMediaSegment: (
    manifestText: string,
    baseUrl: string,
  ) => string | null;
  qualityFromHeight: (height: number) => string;
  getHlsErrorReason: (data: unknown) => string;
  onSegmentUrlCaptured: (segmentUrl: string, overwrite?: boolean) => void;
  onPingMeasured: (pingMs: number) => void;
  onQualityDetected: (quality: string) => void;
  onFirstFragmentLoaded: () => void;
  onFatalError: (reason: string) => void;
}): { destroy: () => void } {
  const { HlsCtor, video, url } = params;
  const BaseLoader = HlsCtor.DefaultConfig.loader as ProbeHlsLoaderConstructor;
  const loader = createProbeHlsLoader(BaseLoader, {
    sourceUrl: url,
    sourceKey: params.sourceKey,
    adFilterType: params.adFilterType,
    blockAdEnabled: params.blockAdEnabled,
    customAdFilterCode: params.customAdFilterCode,
    isAborted: params.isAborted,
    isLikelyHlsUrl: params.isLikelyHlsUrl,
    pickFirstMediaSegment: params.pickFirstMediaSegment,
    onSegmentUrlCaptured: params.onSegmentUrlCaptured,
  });

  const instance = new HlsCtor({
    debug: false,
    enableWorker: false,
    lowLatencyMode: false,
    startLevel: -1,
    maxBufferLength: 2,
    backBufferLength: 0,
    maxBufferSize: 2 * 1024 * 1024,
    loader,
  });

  instance.on(HlsCtor.Events.MANIFEST_LOADED, (_evt, data) => {
    if (!data || typeof data !== 'object' || !('stats' in data)) return;
    const loading = (
      data as { stats?: { loading?: { start?: number; first?: number } } }
    ).stats?.loading;
    const start = loading?.start;
    const first = loading?.first;
    if (
      typeof start === 'number' &&
      typeof first === 'number' &&
      start > 0 &&
      first >= start
    ) {
      params.onPingMeasured(Math.round(first - start));
    }
  });

  instance.on(HlsCtor.Events.MANIFEST_PARSED, (_evt, data) => {
    if (!data || typeof data !== 'object' || !('levels' in data)) return;
    const rawLevels = (data as { levels?: unknown }).levels;
    const levels = Array.isArray(rawLevels)
      ? (rawLevels as Array<{ height?: number }>)
      : [];
    const heights = levels
      .map((l) => (typeof l.height === 'number' ? l.height : 0))
      .filter((h) => h > 0);
    const maxHeight = heights.length > 0 ? Math.max(...heights) : 0;
    params.onQualityDetected(params.qualityFromHeight(maxHeight));
  });

  let firstFragSeen = false;
  instance.on(HlsCtor.Events.FRAG_LOADED, (_evt, data) => {
    if (firstFragSeen) return;
    if (!data || typeof data !== 'object') return;
    const fragUrl = (data as { frag?: { url?: unknown } }).frag?.url;
    if (typeof fragUrl === 'string' && !params.isLikelyHlsUrl(fragUrl)) {
      params.onSegmentUrlCaptured(fragUrl, false);
    }
    firstFragSeen = true;
    params.onFirstFragmentLoaded();
  });

  instance.on(HlsCtor.Events.ERROR, (_evt, data) => {
    const fatal =
      !!data &&
      typeof data === 'object' &&
      'fatal' in data &&
      Boolean((data as { fatal?: unknown }).fatal);
    if (fatal) {
      params.onFatalError(`HLS 错误：${params.getHlsErrorReason(data)}`);
    }
  });

  instance.loadSource(url);
  instance.attachMedia(video);
  try {
    instance.startLoad(0);
  } catch {
    // ignore
  }
  return instance;
}

/** 销毁 hls.js / video 后执行单路独立分片测速，避免并发预加载干扰测速结果 */
export async function runIsolatedSegmentSpeedProbe(params: {
  url: string;
  capturedSegmentUrl: string | null;
  probeDeadline: number;
  parentSignal: AbortSignal;
  speedController: AbortController;
  abortSpeedProbe: () => void;
  blockAdEnabled: boolean;
  adFilterType?: string;
  customAdFilterCode: string;
  sourceKey?: string;
  isLikelyHlsUrl: (url: string) => boolean;
  followManifestToSegment: (
    manifestText: string,
    manifestBaseUrl: string,
    options: {
      signal: AbortSignal;
      filterAds: boolean;
      adFilterType?: string;
      customAdFilterCode: string;
    },
  ) => Promise<{ segmentUrl: string | null; declaredHeight: number }>;
  measureSegmentLoadSpeedDetailed: (
    segmentUrl: string,
    options: {
      signal: AbortSignal;
      timeoutMs: number;
      maxBytes: number;
      partialOnAbort: boolean;
      sourceKey?: string;
    },
  ) => Promise<ProbeSpeedMeasurementLike>;
}): Promise<{
  measurement: ProbeSpeedMeasurementLike | null;
  declaredHeight: number;
}> {
  if (params.parentSignal.aborted || params.speedController.signal.aborted) {
    return { measurement: null, declaredHeight: 0 };
  }
  const remainingMs = Math.max(0, params.probeDeadline - Date.now());
  if (remainingMs < 250) {
    return { measurement: null, declaredHeight: 0 };
  }
  const speedTimeoutMs = Math.min(4500, remainingMs);
  const speedTimer = setTimeout(params.abortSpeedProbe, speedTimeoutMs);
  let declaredHeight = 0;

  try {
    const isHls = params.isLikelyHlsUrl(params.url);
    let targetSegmentUrl = params.capturedSegmentUrl;

    if (isHls && !targetSegmentUrl) {
      const manifestResponse = await fetch(params.url, {
        signal: params.speedController.signal,
        cache: 'no-store',
      });
      if (manifestResponse.ok) {
        const manifestText = await manifestResponse.text();
        const manifestBase = manifestResponse.url || params.url;
        const followed = await params.followManifestToSegment(
          manifestText,
          manifestBase,
          {
            signal: params.speedController.signal,
            filterAds: params.blockAdEnabled,
            adFilterType: params.adFilterType,
            customAdFilterCode: params.customAdFilterCode,
          },
        );
        declaredHeight = followed.declaredHeight;
        targetSegmentUrl = followed.segmentUrl;
      }
    } else if (!isHls && !targetSegmentUrl) {
      targetSegmentUrl = params.url;
    }

    if (
      !targetSegmentUrl ||
      (isHls && params.isLikelyHlsUrl(targetSegmentUrl)) ||
      params.parentSignal.aborted ||
      params.speedController.signal.aborted
    ) {
      return { measurement: null, declaredHeight };
    }

    const remainingForSegMs = Math.max(
      200,
      Math.min(
        isHls ? speedTimeoutMs : Math.min(3000, speedTimeoutMs),
        params.probeDeadline - Date.now(),
      ),
    );
    const measurement = await params.measureSegmentLoadSpeedDetailed(
      targetSegmentUrl,
      {
        signal: params.speedController.signal,
        timeoutMs: remainingForSegMs,
        maxBytes: isHls ? 512 * 1024 : 384 * 1024,
        partialOnAbort: true,
        sourceKey: params.sourceKey,
      },
    );
    return { measurement, declaredHeight };
  } catch {
    return { measurement: null, declaredHeight };
  } finally {
    clearTimeout(speedTimer);
  }
}

/** 结合测速结果判定源是否过慢不可播或标记为「较慢」 */
export function evaluateProbeSpeedVerdict(params: {
  speedMeasurement: ProbeSpeedMeasurementLike | null;
  loadSpeed: string;
  unplayableSlowKbps: number;
  slowSourceKbps: number;
}): { rejectReason?: string; slow: boolean } {
  const { speedMeasurement, loadSpeed, unplayableSlowKbps, slowSourceKbps } =
    params;
  if (
    speedMeasurement?.timedOut &&
    (!speedMeasurement.reachable || speedMeasurement.bytes === 0)
  ) {
    return {
      rejectReason: '分片测速超时（当前源过慢或不可用）',
      slow: true,
    };
  }
  const speedKbps = parseSpeedToKBps(loadSpeed);
  if (speedKbps > 0 && speedKbps < unplayableSlowKbps) {
    return {
      rejectReason: `源速度过慢 (${loadSpeed})`,
      slow: true,
    };
  }
  return { slow: speedKbps > 0 && speedKbps < slowSourceKbps };
}
