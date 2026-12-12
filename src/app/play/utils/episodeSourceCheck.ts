import { getHlsPlaybackMode, supportsNativeHls } from '@/lib/hls-playback';
import {
  followManifestToSegment,
  formatSpeed,
  getOptimalProbeConcurrency,
  isLikelyHlsUrl,
  measurePingTimeMs,
  measureSegmentLoadSpeed,
  measureSegmentLoadSpeedDetailed,
  pickDeclaredResolutionHeight,
  pickFirstMediaSegment,
  qualityFromHeight,
  readLocalAdFilterSettings,
  type SegmentSpeedMeasurement,
} from '@/lib/media/m3u8-probe';
import type { SearchResult } from '@/lib/types';

import {
  attachHlsProbeSession,
  createOffscreenProbeVideo,
  evaluateProbeSpeedVerdict,
  getProbeMediaErrorMessage,
  type ProbeHlsConstructorLike,
  runIsolatedSegmentSpeedProbe,
  teardownOffscreenProbeVideo,
} from './episodeProbeRuntime';
import { parseSpeedToKBps } from './helpers';

export {
  followManifestToSegment,
  formatSpeed,
  getOptimalProbeConcurrency,
  isLikelyHlsUrl,
  measurePingTimeMs,
  measureSegmentLoadSpeed,
  measureSegmentLoadSpeedDetailed,
  pickDeclaredResolutionHeight,
  pickFirstMediaSegment,
  qualityFromHeight,
  readLocalAdFilterSettings,
  type SegmentSpeedMeasurement,
};

/** 低于该速度（KB/s）的分片在 10s 起播窗口内极易超时失败，探测阶段直接判慢源异常 */
export const UNPLAYABLE_SLOW_SPEED_KBPS = 50;
/** 低于该速度（KB/s）的可播源在列表里标记为「较慢」（琥珀色），不误标为绿色流畅源 */
export const SLOW_SOURCE_SPEED_KBPS = 180;

export type EpisodeProbeSpeedTier = 'normal' | 'slow' | 'unknown';

export function classifyEpisodeProbeSpeed(
  loadSpeed?: string,
  slow?: boolean,
): EpisodeProbeSpeedTier {
  if (slow) return 'slow';
  if (!loadSpeed || loadSpeed === '未知') return 'unknown';
  const kbps = parseSpeedToKBps(loadSpeed);
  if (kbps <= 0) return 'unknown';
  return kbps < SLOW_SOURCE_SPEED_KBPS ? 'slow' : 'normal';
}

export type EpisodeSourceCheckStatus =
  | 'pending'
  | 'checking'
  | 'success'
  | 'error'
  | 'skipped'
  | 'cancelled';

export interface EpisodeSourceCheckResult {
  sourceKey: string;
  episodeIndex: number;
  status: EpisodeSourceCheckStatus;
  url?: string;
  quality?: string;
  loadSpeed?: string;
  /** 首字节延迟（ms），0 表示未知 */
  pingTimeMs?: number;
  /** 虽可播但实测速度偏慢，UI 降级展示避免误导 */
  slow?: boolean;
  message?: string;
  details?: string;
  checkedAt?: number;
}

export interface EpisodeSourceCheckPlanItem {
  source: SearchResult;
  sourceKey: string;
  episodeIndex: number;
  episodeData?: string;
  skippedReason?: string;
}

export function buildEpisodeSourceKey(
  source: Pick<SearchResult, 'source' | 'id'>,
): string {
  return `${String(source.source)}-${String(source.id)}`;
}

export function buildEpisodeProbeCacheKey(
  sourceKey: string,
  episodeIndex: number,
): string {
  return `${sourceKey}::episode-${episodeIndex}`;
}

/** 探测结果复用有效期：自动测速与手动检查在 TTL 内共用结果，避免重复下载 */
export const EPISODE_PROBE_CACHE_TTL_MS = 5 * 60 * 1000;

export function isFinalEpisodeProbeStatus(
  status: EpisodeSourceCheckStatus,
): boolean {
  return status === 'success' || status === 'error' || status === 'skipped';
}

/**
 * 判断探测结果是否仍可复用：
 * - 仅终态结果可复用（checking/cancelled 不算）
 * - checkedAt 为 0 的占位结果（如首屏预计算数据）不参与复用
 * - 播放地址变化（如详情补全后替换了 episodes）视为过期
 */
export function isEpisodeProbeResultFresh(
  result: EpisodeSourceCheckResult | undefined,
  currentUrl?: string,
  now: number = Date.now(),
): boolean {
  if (!result) return false;
  if (!isFinalEpisodeProbeStatus(result.status)) return false;
  if (!result.checkedAt) return false;
  if (now - result.checkedAt > EPISODE_PROBE_CACHE_TTL_MS) return false;
  if (currentUrl && result.url && result.url !== currentUrl) return false;
  return true;
}

export class EpisodeSourceProbeError extends Error {
  details?: string;

  constructor(message: string, details?: string) {
    super(message);
    this.name = 'EpisodeSourceProbeError';
    this.details = details;
  }
}

function getHlsErrorReason(data: unknown): string {
  if (!data || typeof data !== 'object') return '未知 HLS 错误';

  const response =
    'response' in data &&
    typeof (data as { response?: unknown }).response === 'object'
      ? (data as { response?: { code?: unknown } }).response
      : undefined;
  const code = response?.code;
  if (code === 0) return '网络被拒（可能受地区/代理限制或未开放 CORS）';
  if (code === 403) return '403 禁止访问，可能需要白名单';

  const reason =
    'reason' in data &&
    typeof (data as { reason?: unknown }).reason === 'string'
      ? (data as { reason: string }).reason
      : undefined;
  const details =
    'details' in data &&
    typeof (data as { details?: unknown }).details === 'string'
      ? (data as { details: string }).details
      : undefined;

  return reason || details || '未知 HLS 错误';
}

async function getProbeHls(video: HTMLVideoElement, url: string) {
  if (!isLikelyHlsUrl(url)) return null;
  // iPad 的离屏探测优先使用原生 HLS，避免在主播放器之外再创建 HLS 实例。
  const ua = navigator.userAgent;
  const isIPad =
    /iPad/i.test(ua) ||
    (ua.includes('Macintosh') &&
      typeof navigator.maxTouchPoints === 'number' &&
      navigator.maxTouchPoints > 2);
  if (isIPad && supportsNativeHls(video)) return null;

  const { loadHlsModule } = await import('@/lib/media/player-cdn-loader');
  const Hls = await loadHlsModule();
  const mode = getHlsPlaybackMode(Hls, video);
  if (mode === 'unsupported') {
    throw new EpisodeSourceProbeError('当前浏览器不支持 HLS 播放');
  }
  return mode === 'hls.js' ? Hls : null;
}

export async function probePlayableMediaUrl(
  url: string,
  options: {
    timeoutMs: number;
    signal: AbortSignal;
    /** 传给自定义去广告代码的源类型，与主播放器的过滤口径保持一致 */
    adFilterType?: string;
    /** 源 key：部分 CDN（如爱奇艺源）的分片请求须携带防盗链参数 */
    sourceKey?: string;
  },
): Promise<{
  quality: string;
  loadSpeed: string;
  pingTimeMs: number;
  slow?: boolean;
}> {
  if (!url.trim()) {
    throw new EpisodeSourceProbeError('播放地址为空');
  }
  if (!/^https?:\/\//i.test(url)) {
    throw new EpisodeSourceProbeError('播放地址格式无效');
  }

  const video = createOffscreenProbeVideo();

  let done = false;
  let hasMetadata = false;
  let hasFirstFrag = false;
  let capturedSegmentUrl: string | null = null;
  let pendingResolveTimer: ReturnType<typeof setTimeout> | null = null;

  let quality = '未知';
  let loadSpeed = '未知';
  let pingTimeMs = 0;
  let speedMeasurement: SegmentSpeedMeasurement | null = null;

  const probeDeadline = Date.now() + options.timeoutMs;
  const { enabled: blockAdEnabled, customCode: customAdFilterCode } =
    readLocalAdFilterSettings();

  const speedController = new AbortController();
  const abortSpeedProbe = () => {
    try {
      if (!speedController.signal.aborted) speedController.abort();
    } catch {
      // ignore
    }
  };
  options.signal.addEventListener('abort', abortSpeedProbe, { once: true });

  let hlsInstance: { destroy: () => void } | null = null;

  const cleanup = (opts: { clearSrc?: boolean } = {}) => {
    if (pendingResolveTimer) {
      clearTimeout(pendingResolveTimer);
      pendingResolveTimer = null;
    }
    options.signal.removeEventListener('abort', abortSpeedProbe);
    try {
      hlsInstance?.destroy();
    } catch {
      // ignore
    }
    hlsInstance = null;
    teardownOffscreenProbeVideo(video, opts.clearSrc !== false);
  };

  if (options.signal.aborted) {
    cleanup();
    throw new EpisodeSourceProbeError('已取消');
  }

  return new Promise((resolve, reject) => {
    void (async () => {
      const detachListeners = () => {
        clearTimeout(timeoutId);
        options.signal.removeEventListener('abort', onAbort);
        video.removeEventListener('loadedmetadata', onLoadedMetadata);
        video.removeEventListener('playing', onPlaying);
        video.removeEventListener('error', onVideoError);
      };

      const safeResolve = async () => {
        if (done) return;
        done = true;
        detachListeners();

        // 必须在 cleanup() 之前读分辨率：cleanup 会清空 src 使 videoHeight 归零
        if (quality === '未知' && video.videoHeight > 0) {
          quality = qualityFromHeight(video.videoHeight);
        }
        cleanup();

        options.signal.addEventListener('abort', abortSpeedProbe, {
          once: true,
        });
        try {
          const speedResult = await runIsolatedSegmentSpeedProbe({
            url,
            capturedSegmentUrl,
            probeDeadline,
            parentSignal: options.signal,
            speedController,
            abortSpeedProbe,
            blockAdEnabled,
            adFilterType: options.adFilterType,
            customAdFilterCode,
            sourceKey: options.sourceKey,
            isLikelyHlsUrl,
            followManifestToSegment,
            measureSegmentLoadSpeedDetailed,
          });
          if (speedResult.declaredHeight > 0 && quality === '未知') {
            quality = qualityFromHeight(speedResult.declaredHeight);
          }
          if (speedResult.measurement) {
            speedMeasurement =
              speedResult.measurement as SegmentSpeedMeasurement;
            if (speedResult.measurement.speed !== '未知') {
              loadSpeed = speedResult.measurement.speed;
            }
          }
        } finally {
          options.signal.removeEventListener('abort', abortSpeedProbe);
        }

        if (options.signal.aborted) {
          reject(new EpisodeSourceProbeError('已取消'));
          return;
        }

        const verdict = evaluateProbeSpeedVerdict({
          speedMeasurement,
          loadSpeed,
          unplayableSlowKbps: UNPLAYABLE_SLOW_SPEED_KBPS,
          slowSourceKbps: SLOW_SOURCE_SPEED_KBPS,
        });
        if (verdict.rejectReason) {
          reject(new EpisodeSourceProbeError(verdict.rejectReason));
          return;
        }
        resolve({ quality, loadSpeed, pingTimeMs, slow: verdict.slow });
      };

      const safeReject = (message: string, details?: string) => {
        if (done) return;
        done = true;
        detachListeners();
        abortSpeedProbe();
        cleanup();
        reject(new EpisodeSourceProbeError(message, details));
      };

      const maybeResolve = () => {
        if (done) return;
        if (video.readyState >= 3) {
          void safeResolve();
          return;
        }
        if (hasMetadata && (hasFirstFrag || !isLikelyHlsUrl(url))) {
          if (isLikelyHlsUrl(url) && quality === '未知') {
            if (!pendingResolveTimer) {
              pendingResolveTimer = setTimeout(() => {
                pendingResolveTimer = null;
                if (!done) void safeResolve();
              }, 1500);
            }
            return;
          }
          void safeResolve();
        }
      };

      const onAbort = () => {
        void safeReject('已取消');
      };

      const timeoutId = setTimeout(() => {
        void safeReject(`检测超时 (${options.timeoutMs}ms)`);
      }, options.timeoutMs);

      const onLoadedMetadata = () => {
        hasMetadata = true;
        if (!isLikelyHlsUrl(url)) {
          quality = qualityFromHeight(video.videoHeight);
        }
        maybeResolve();
      };

      const onPlaying = () => {
        maybeResolve();
      };

      const onVideoError = () => {
        void safeReject(
          getProbeMediaErrorMessage(video.error),
          video.error?.message,
        );
      };

      video.addEventListener('loadedmetadata', onLoadedMetadata);
      video.addEventListener('playing', onPlaying);
      video.addEventListener('error', onVideoError);
      options.signal.addEventListener('abort', onAbort, { once: true });

      try {
        const HlsCtor = await getProbeHls(video, url);
        if (done) return;
        if (HlsCtor) {
          hlsInstance = attachHlsProbeSession({
            HlsCtor: HlsCtor as unknown as ProbeHlsConstructorLike,
            video,
            url,
            sourceKey: options.sourceKey,
            adFilterType: options.adFilterType,
            blockAdEnabled,
            customAdFilterCode,
            isAborted: () => done || options.signal.aborted,
            isLikelyHlsUrl,
            pickFirstMediaSegment,
            qualityFromHeight,
            getHlsErrorReason,
            onSegmentUrlCaptured: (segUrl, overwrite) => {
              if (overwrite || !capturedSegmentUrl) {
                capturedSegmentUrl = segUrl;
              }
            },
            onPingMeasured: (ms) => {
              pingTimeMs = ms;
            },
            onQualityDetected: (detected) => {
              quality = detected;
            },
            onFirstFragmentLoaded: () => {
              hasFirstFrag = true;
              if (quality === '未知' && video.videoHeight > 0) {
                quality = qualityFromHeight(video.videoHeight);
              }
              maybeResolve();
            },
            onFatalError: (reason) => {
              void safeReject(reason);
            },
          });
        } else {
          pingTimeMs = await measurePingTimeMs(url, {
            signal: options.signal,
          });
          if (done) return;
          video.src = url;
          video.load();
        }

        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch((err: unknown) => {
            const message =
              err instanceof Error &&
              (err.message.includes('NotAllowedError') ||
                err.message.includes('AbortError'))
                ? '浏览器阻止了自动播放，将改用加载判定'
                : err instanceof Error
                  ? err.message
                  : '浏览器拒绝播放该流';

            if (message.includes('自动播放')) {
              return;
            }
            void safeReject(message);
          });
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : '检测失败';
        void safeReject(message);
      }
    })().catch((e) => {
      const message = e instanceof Error ? e.message : '检测失败';
      reject(new EpisodeSourceProbeError(message));
    });
  });
}

export function planEpisodeSourceChecks(params: {
  sources: SearchResult[];
  episodeIndex: number;
  currentSource?: string;
  currentId?: string;
}): EpisodeSourceCheckPlanItem[] {
  const { sources, episodeIndex, currentSource, currentId } = params;
  const sorted = [...sources].sort((a, b) => {
    const aIsCurrent =
      a.source?.toString() === currentSource?.toString() &&
      a.id?.toString() === currentId?.toString();
    const bIsCurrent =
      b.source?.toString() === currentSource?.toString() &&
      b.id?.toString() === currentId?.toString();
    if (aIsCurrent && !bIsCurrent) return -1;
    if (!aIsCurrent && bIsCurrent) return 1;
    return 0;
  });

  return sorted.map((source) => {
    const sourceKey = buildEpisodeSourceKey(source);
    const episodes = source.episodes || [];
    if (!Array.isArray(episodes) || episodes.length === 0) {
      return {
        source,
        sourceKey,
        episodeIndex,
        skippedReason: '无播放地址',
      };
    }
    if (episodeIndex < 0 || episodeIndex >= episodes.length) {
      return {
        source,
        sourceKey,
        episodeIndex,
        skippedReason: '无此集',
      };
    }
    const episodeData = (episodes[episodeIndex] || '').trim();
    if (!episodeData) {
      return {
        source,
        sourceKey,
        episodeIndex,
        skippedReason: '播放地址为空',
      };
    }
    return {
      source,
      sourceKey,
      episodeIndex,
      episodeData,
    };
  });
}

export async function runEpisodeSourceChecks(params: {
  plan: EpisodeSourceCheckPlanItem[];
  signal: AbortSignal;
  resolveUrl: (
    item: EpisodeSourceCheckPlanItem,
    signal: AbortSignal,
  ) => Promise<{ url?: string; skippedReason?: string }>;
  probeUrl: (
    url: string,
    signal: AbortSignal,
    item: EpisodeSourceCheckPlanItem,
  ) => Promise<{
    quality: string;
    loadSpeed: string;
    pingTimeMs: number;
    slow?: boolean;
  }>;
  /** 命中未过期结果时直接复用，跳过真实探测（保留原始 checkedAt） */
  resolveCache?: (
    item: EpisodeSourceCheckPlanItem,
  ) => EpisodeSourceCheckResult | null;
  /** 最大探测并发数（默认 1 串行，保证测速不受互抢带宽影响） */
  concurrency?: number;
  onUpdate: (next: EpisodeSourceCheckResult) => void;
}): Promise<void> {
  const {
    plan,
    signal,
    resolveUrl,
    probeUrl,
    resolveCache,
    concurrency: rawConcurrency,
    onUpdate,
  } = params;

  const emit = (patch: Omit<EpisodeSourceCheckResult, 'checkedAt'>) => {
    onUpdate({ ...patch, checkedAt: Date.now() });
  };

  const concurrency = Math.max(1, Math.floor(rawConcurrency ?? 1));
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < plan.length) {
      if (signal.aborted) {
        while (cursor < plan.length) {
          const cancelledItem = plan[cursor];
          cursor += 1;
          emit({
            sourceKey: cancelledItem.sourceKey,
            episodeIndex: cancelledItem.episodeIndex,
            status: 'cancelled',
            message: '已取消',
          });
        }
        return;
      }

      const item = plan[cursor];
      cursor += 1;

      if (item.skippedReason) {
        emit({
          sourceKey: item.sourceKey,
          episodeIndex: item.episodeIndex,
          status: 'skipped',
          message: item.skippedReason,
        });
        continue;
      }

      if (resolveCache) {
        const cached = resolveCache(item);
        if (cached && isFinalEpisodeProbeStatus(cached.status)) {
          onUpdate(cached);
          continue;
        }
      }

      emit({
        sourceKey: item.sourceKey,
        episodeIndex: item.episodeIndex,
        status: 'checking',
        message: '检测中',
      });

      try {
        const resolved = await resolveUrl(item, signal);
        if (resolved.skippedReason) {
          emit({
            sourceKey: item.sourceKey,
            episodeIndex: item.episodeIndex,
            status: 'skipped',
            message: resolved.skippedReason,
          });
          continue;
        }

        const url = (resolved.url || '').trim();
        if (!url) {
          emit({
            sourceKey: item.sourceKey,
            episodeIndex: item.episodeIndex,
            status: 'error',
            message: '解析后播放地址为空',
          });
          continue;
        }

        const metrics = await probeUrl(url, signal, item);
        emit({
          sourceKey: item.sourceKey,
          episodeIndex: item.episodeIndex,
          status: 'success',
          url,
          quality: metrics.quality,
          loadSpeed: metrics.loadSpeed,
          pingTimeMs: metrics.pingTimeMs,
          slow: metrics.slow,
          message: metrics.slow ? '速度偏慢' : '可播放',
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : '检测失败';
        const details =
          err instanceof EpisodeSourceProbeError ? err.details : undefined;

        emit({
          sourceKey: item.sourceKey,
          episodeIndex: item.episodeIndex,
          status: signal.aborted ? 'cancelled' : 'error',
          message: signal.aborted ? '已取消' : message,
          details,
        });
      }
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, Math.max(1, plan.length)) },
      () => worker(),
    ),
  );
}
