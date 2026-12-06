import type {
  DynamicBufferArtLike,
  DynamicBufferHlsLike,
  DynamicBufferPlan,
} from './dynamicBuffer';

const MIN_REAL_LOAD_SAMPLE_MS = 5;

const HLS_EVENTS = {
  FRAG_LOADING: 'hlsFragLoading',
  FRAG_LOADED: 'hlsFragLoaded',
  FRAG_LOAD_EMERGENCY_ABORTED: 'hlsFragLoadEmergencyAborted',
  LEVEL_LOADED: 'hlsLevelLoaded',
  ERROR: 'hlsError',
  DESTROYING: 'hlsDestroying',
} as const;

const HLS_ERROR_DETAILS = {
  BUFFER_FULL_ERROR: 'bufferFullError',
  BUFFER_STALLED_ERROR: 'bufferStalledError',
  FRAG_LOAD_ERROR: 'fragLoadError',
  FRAG_LOAD_TIMEOUT: 'fragLoadTimeOut',
} as const;

export interface InFlightFragState {
  sn: string | number;
  startedAt: number;
  durationSec: number;
}

export interface DynamicBufferHlsTelemetryState {
  sampleCount: number;
  realSampleCount: number;
  ewmaSpeedRatio: number | null;
  ewmaTtfbMs: number | null;
  ewmaBitrateBps: number | null;
  ewmaThroughputBps: number | null;
  stallBoostSeconds: number;
  inFlightFrag: InFlightFragState | null;
  inFlightSlowRatio: number | null;
  quotaCapSeconds: number | null;
  isLive: boolean;
  lastHistoryFlushAt: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * 绑定 HLS 实例事件以采集真实分片速率、TTFB、码率、缓冲配额上限与卡顿信号。
 */
export function bindDynamicBufferHlsEvents(deps: {
  hls: DynamicBufferHlsLike;
  art: DynamicBufferArtLike;
  state: DynamicBufferHlsTelemetryState;
  now: () => number;
  isDisposed: () => boolean;
  isActiveHls: (hls: DynamicBufferHlsLike) => boolean;
  resolveArtVideo: (
    art: DynamicBufferArtLike,
  ) => HTMLVideoElement | null | undefined;
  getForwardBufferedSeconds: (
    video: HTMLVideoElement | null | undefined,
  ) => number;
  persistSpeedHint: (currentNow: number) => void;
  flushSpeedHistory: () => void;
  recordStall: (boostSeconds: number, allowNotice: boolean) => void;
  recomputeAndApply: (options?: { allowNotice?: boolean }) => DynamicBufferPlan;
  buildPlan: (currentNow: number) => DynamicBufferPlan;
  syncWatchdog: () => void;
  onRebufferProgressCheck: () => void;
  maybeStartRebufferHold: (
    video: HTMLVideoElement | null | undefined,
    plan: DynamicBufferPlan,
  ) => boolean;
  detachHls: () => void;
}): (() => void) | null {
  const { hls, state } = deps;
  if (typeof hls.on !== 'function') {
    return null;
  }

  const onFragLoading = (_event: unknown, data: unknown) => {
    if (deps.isDisposed()) return;
    const record = asRecord(data);
    const frag = asRecord(record?.frag);
    if (!frag) return;
    const sn = frag.sn;
    if (sn === 'initSegment') return;
    const fragType = frag.type;
    if (typeof fragType === 'string' && fragType !== 'main') return;
    const duration =
      typeof frag.duration === 'number' && frag.duration > 0
        ? frag.duration
        : 4;
    state.inFlightFrag = {
      sn: typeof sn === 'number' || typeof sn === 'string' ? sn : 'unknown',
      startedAt: deps.now(),
      durationSec: duration,
    };
    state.inFlightSlowRatio = null;
    deps.syncWatchdog();
  };

  const onFragLoaded = (_event: unknown, data: unknown) => {
    if (deps.isDisposed()) return;
    const record = asRecord(data);
    const frag = asRecord(record?.frag);
    const part = asRecord(record?.part);
    const stats =
      asRecord(part?.stats) ?? asRecord(frag?.stats) ?? asRecord(record?.stats);
    const sn = frag?.sn;
    const fragType = frag?.type;
    if (
      !frag ||
      sn === 'initSegment' ||
      (typeof fragType === 'string' && fragType !== 'main')
    ) {
      return;
    }

    const fallbackStart = state.inFlightFrag?.startedAt;
    state.inFlightFrag = null;
    state.inFlightSlowRatio = null;

    if (stats?.aborted === true) {
      deps.syncWatchdog();
      return;
    }

    const durationSec =
      typeof part?.duration === 'number' && part.duration > 0
        ? part.duration
        : typeof frag.duration === 'number' && frag.duration > 0
          ? frag.duration
          : 0;
    if (durationSec <= 0) {
      deps.syncWatchdog();
      return;
    }

    const loading = asRecord(stats?.loading);
    const start =
      typeof loading?.start === 'number' ? loading.start : fallbackStart;
    const first = typeof loading?.first === 'number' ? loading.first : 0;
    const end = typeof loading?.end === 'number' ? loading.end : undefined;
    const totalLoadMs =
      typeof start === 'number' && typeof end === 'number' && end > start
        ? end - start
        : 0;

    // 小于 5ms 多为浏览器内存/磁盘缓存命中或同步桩，避免污染真实 CDN 测速
    if (totalLoadMs < MIN_REAL_LOAD_SAMPLE_MS) {
      deps.syncWatchdog();
      return;
    }

    state.sampleCount += 1;
    state.realSampleCount += 1;
    const rawRatio = clamp((durationSec * 1000) / totalLoadMs, 0.1, 20);
    const alphaRatio =
      state.ewmaSpeedRatio === null
        ? 1
        : rawRatio < state.ewmaSpeedRatio
          ? 0.45
          : 0.18;
    state.ewmaSpeedRatio =
      state.ewmaSpeedRatio === null
        ? rawRatio
        : state.ewmaSpeedRatio + alphaRatio * (rawRatio - state.ewmaSpeedRatio);

    if (typeof start === 'number' && first >= start) {
      const ttfbSample = clamp(first - start, 0, totalLoadMs);
      const alphaTtfb =
        state.ewmaTtfbMs === null
          ? 1
          : ttfbSample > state.ewmaTtfbMs
            ? 0.4
            : 0.2;
      state.ewmaTtfbMs =
        state.ewmaTtfbMs === null
          ? ttfbSample
          : state.ewmaTtfbMs + alphaTtfb * (ttfbSample - state.ewmaTtfbMs);
    }

    const loadedBytes =
      typeof stats?.loaded === 'number' && stats.loaded > 0 ? stats.loaded : 0;
    if (loadedBytes > 0) {
      const sampleBitrate = (loadedBytes * 8) / durationSec;
      state.ewmaBitrateBps =
        state.ewmaBitrateBps === null
          ? sampleBitrate
          : state.ewmaBitrateBps * 0.7 + sampleBitrate * 0.3;

      const sampleThroughput = (loadedBytes * 8 * 1000) / totalLoadMs;
      const alphaTp =
        state.ewmaThroughputBps === null
          ? 1
          : sampleThroughput < state.ewmaThroughputBps
            ? 0.45
            : 0.2;
      state.ewmaThroughputBps =
        state.ewmaThroughputBps === null
          ? sampleThroughput
          : state.ewmaThroughputBps +
            alphaTp * (sampleThroughput - state.ewmaThroughputBps);
    }

    const currentNow = deps.now();
    deps.persistSpeedHint(currentNow);
    if (currentNow - state.lastHistoryFlushAt >= 60_000) {
      deps.flushSpeedHistory();
    }
    deps.recomputeAndApply({ allowNotice: true });
    deps.onRebufferProgressCheck();
  };

  const onLevelLoaded = (_event: unknown, data: unknown) => {
    if (deps.isDisposed()) return;
    const record = asRecord(data);
    const details = asRecord(record?.details);
    if (typeof details?.live === 'boolean' && details.live !== state.isLive) {
      state.isLive = details.live;
      deps.recomputeAndApply();
    }
  };

  const onEmergencyAbort = () => {
    if (deps.isDisposed()) return;
    state.inFlightFrag = null;
    state.inFlightSlowRatio = null;
    deps.recordStall(20, true);
  };

  const onHlsError = (_event: unknown, data: unknown) => {
    if (deps.isDisposed()) return;
    const record = asRecord(data);
    const details = record?.details;
    if (details === HLS_ERROR_DETAILS.BUFFER_FULL_ERROR) {
      const forwardSec = deps.getForwardBufferedSeconds(
        deps.resolveArtVideo(deps.art),
      );
      const configMaxMax =
        typeof hls.config?.maxMaxBufferLength === 'number'
          ? hls.config.maxMaxBufferLength
          : 60;
      const nextCap = Math.max(
        15,
        Math.floor(Math.min(configMaxMax, Math.max(20, forwardSec * 0.85))),
      );
      state.quotaCapSeconds =
        state.quotaCapSeconds === null
          ? nextCap
          : Math.min(state.quotaCapSeconds, nextCap);
      state.stallBoostSeconds = 0;
      deps.recomputeAndApply();
      return;
    }

    if (details === HLS_ERROR_DETAILS.BUFFER_STALLED_ERROR) {
      const video = deps.resolveArtVideo(deps.art);
      if (video && !video.seeking && !video.paused) {
        deps.recordStall(30, true);
        deps.maybeStartRebufferHold(video, deps.buildPlan(deps.now()));
      }
      return;
    }

    if (
      details === HLS_ERROR_DETAILS.FRAG_LOAD_TIMEOUT ||
      details === HLS_ERROR_DETAILS.FRAG_LOAD_ERROR
    ) {
      state.inFlightFrag = null;
      state.inFlightSlowRatio = null;
      deps.recordStall(20, true);
    }
  };

  const onDestroying = () => {
    if (deps.isActiveHls(hls)) {
      deps.detachHls();
    }
  };

  hls.on(HLS_EVENTS.FRAG_LOADING, onFragLoading);
  hls.on(HLS_EVENTS.FRAG_LOADED, onFragLoaded);
  hls.on(HLS_EVENTS.LEVEL_LOADED, onLevelLoaded);
  hls.on(HLS_EVENTS.FRAG_LOAD_EMERGENCY_ABORTED, onEmergencyAbort);
  hls.on(HLS_EVENTS.ERROR, onHlsError);
  hls.on(HLS_EVENTS.DESTROYING, onDestroying);

  return () => {
    hls.off?.(HLS_EVENTS.FRAG_LOADING, onFragLoading);
    hls.off?.(HLS_EVENTS.FRAG_LOADED, onFragLoaded);
    hls.off?.(HLS_EVENTS.LEVEL_LOADED, onLevelLoaded);
    hls.off?.(HLS_EVENTS.FRAG_LOAD_EMERGENCY_ABORTED, onEmergencyAbort);
    hls.off?.(HLS_EVENTS.ERROR, onHlsError);
    hls.off?.(HLS_EVENTS.DESTROYING, onDestroying);
  };
}
