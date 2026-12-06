import { filterAdsFromM3U8Async } from '@/lib/ad-filter';

import { appendSourceFragmentParam } from './fragment-url-params';
import {
  PLAY_STORAGE_KEYS,
  readStorageBoolean,
  readStorageString,
} from './play-storage';

/**
 * 读取本地去广告开关与自定义去广告代码（与 Play 页保持一致，默认开启）。
 */
export function readLocalAdFilterSettings(): {
  enabled: boolean;
  customCode: string;
} {
  const enabled = readStorageBoolean(PLAY_STORAGE_KEYS.blockAdEnabled, true);
  const customCode =
    readStorageString(PLAY_STORAGE_KEYS.customAdFilterCode) || '';
  return { enabled: enabled !== false, customCode };
}

interface NetworkInformationLike {
  downlink?: number;
  effectiveType?: string;
}

type NavigatorWithConnection = Navigator & {
  connection?: NetworkInformationLike;
  mozConnection?: NetworkInformationLike;
  webkitConnection?: NetworkInformationLike;
};

/**
 * 探测并发数（基于 Network Information API 动态调整，默认 2）。
 * 与播放源优选保持同一策略，避免大批量并发探测挤占正在播放的视频带宽。
 */
export function getOptimalProbeConcurrency(): number {
  if (typeof navigator === 'undefined') return 2;
  const networkNavigator = navigator as NavigatorWithConnection;
  const connection =
    networkNavigator.connection ||
    networkNavigator.mozConnection ||
    networkNavigator.webkitConnection;
  if (connection) {
    const downlink = connection.downlink ?? 0;
    const effectiveType = connection.effectiveType;

    if (downlink > 10) return 4;
    if (downlink > 5) return 3;
    if (downlink > 2) return 2;
    if (effectiveType === '4g') return 3;
    if (effectiveType === '3g') return 2;
    return 1;
  }
  return 2;
}

export function isLikelyHlsUrl(url: string): boolean {
  return /\.m3u8(?:$|[?#])/i.test(url);
}

export function qualityFromHeight(height: number): string {
  if (!height || height <= 0) return '未知';
  if (height >= 2160) return '4K';
  if (height >= 1440) return '2K';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  return 'SD';
}

export function formatSpeed(bytes: number, durationMs: number): string {
  if (!bytes || bytes <= 0 || !durationMs || durationMs <= 0) return '未知';
  const seconds = durationMs / 1000;
  const kbps = bytes / 1024 / seconds;
  if (kbps >= 1024) {
    return `${(kbps / 1024).toFixed(2)} MB/s`;
  }
  return `${kbps.toFixed(2)} KB/s`;
}

/**
 * 串行 HEAD 探活：仅在拿不到 hls.js 统计的直链场景使用。
 * 失败/超时/中止统一返回 0（表示未知），避免把超时伪装成真实延迟。
 */
export async function measurePingTimeMs(
  url: string,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<number> {
  const timeoutMs =
    typeof options.timeoutMs === 'number' ? options.timeoutMs : 2000;

  if (options.signal?.aborted) return 0;

  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    await fetch(url, {
      method: 'HEAD',
      mode: 'no-cors',
      signal: controller.signal,
    });
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }

  return Math.round(performance.now() - start);
}

/**
 * 从 m3u8 文本中取首个可用的媒体分片相对地址（忽略注释、EXT-X-KEY 等标签）。
 * 返回绝对 URL；找不到返回 null。
 */
export function pickFirstMediaSegment(
  manifestText: string,
  baseUrl: string,
): string | null {
  if (!manifestText) return null;
  for (const rawLine of manifestText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    try {
      return new URL(line, baseUrl).toString();
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * 从 m3u8 文本中读取声明的最大分辨率高度。
 */
export function pickDeclaredResolutionHeight(manifestText: string): number {
  if (!manifestText) return 0;

  let maxHeight = 0;
  const patterns = [
    /RESOLUTION\s*=\s*(\d{2,5})\s*[xX]\s*(\d{2,5})/g,
    /#EXT-X-RESOLUTION\s*[:=]\s*(\d{2,5})\s*[xX]\s*(\d{2,5})/g,
  ];

  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(manifestText)) !== null) {
      const height = Number.parseInt(match[2], 10);
      if (Number.isFinite(height) && height > maxHeight) {
        maxHeight = height;
      }
    }
  }

  return maxHeight;
}

export interface SegmentSpeedMeasurement {
  speed: string;
  reachable: boolean;
  status?: number;
  bytes: number;
  durationMs: number;
  ttfbMs?: number;
  timedOut?: boolean;
}

/**
 * 顺着 manifest 走到真正的媒体分片。
 */
export async function followManifestToSegment(
  manifestText: string,
  baseUrl: string,
  options: {
    signal?: AbortSignal;
    cache?: RequestCache;
    filterAds?: boolean;
    adFilterType?: string;
    customAdFilterCode?: string;
  } = {},
): Promise<{ segmentUrl: string | null; declaredHeight: number }> {
  const applyFilter = async (text: string, manifestBaseUrl: string) =>
    options.filterAds
      ? filterAdsFromM3U8Async(text, {
          type: options.adFilterType,
          customCode: options.customAdFilterCode,
          baseUrl: manifestBaseUrl,
        })
      : text;

  const declaredHeightOuter = pickDeclaredResolutionHeight(manifestText);
  let declaredHeight = declaredHeightOuter;
  let segmentUrl = pickFirstMediaSegment(
    await applyFilter(manifestText, baseUrl),
    baseUrl,
  );

  if (!segmentUrl || !isLikelyHlsUrl(segmentUrl)) {
    return { segmentUrl, declaredHeight };
  }

  try {
    const response = await fetch(segmentUrl, {
      signal: options.signal,
      cache: options.cache ?? 'no-store',
    });
    if (!response.ok) return { segmentUrl, declaredHeight };
    const childText = await response.text();
    if (!/#EXT(?:M3U|-X-|INF)/i.test(childText)) {
      return { segmentUrl: null, declaredHeight };
    }

    if (declaredHeight === 0) {
      const childHeight = pickDeclaredResolutionHeight(childText);
      if (childHeight > 0) declaredHeight = childHeight;
    }

    const childBase = response.url || segmentUrl;
    const childSegment = pickFirstMediaSegment(
      await applyFilter(childText, childBase),
      childBase,
    );
    if (childSegment) segmentUrl = childSegment;
  } catch {
    // 子列表读取失败时保留外层信息
  }

  return { segmentUrl, declaredHeight };
}

/**
 * 以独立请求精确测量首个分片下载速度，并暴露明确的可达性信息供选源复用。
 */
export async function measureSegmentLoadSpeedDetailed(
  segmentUrl: string,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    maxBytes?: number;
    partialOnAbort?: boolean;
    sourceKey?: string;
  } = {},
): Promise<SegmentSpeedMeasurement> {
  const timeoutMs =
    typeof options.timeoutMs === 'number' ? options.timeoutMs : 5000;
  const maxBytes =
    typeof options.maxBytes === 'number' ? options.maxBytes : 512 * 1024;
  const partialOnAbort = options.partialOnAbort === true;

  if (options.signal?.aborted) {
    return { speed: '未知', reachable: false, bytes: 0, durationMs: 0 };
  }

  const MIN_SAMPLE_BYTES = 64 * 1024;
  const RELAXED_SAMPLE_BYTES = 16 * 1024;
  const MIN_SAMPLE_MS = 20;

  const isSampleValid = (
    sampleBytes: number,
    sampleDuration: number,
    isPartial: boolean,
    isTimedOut: boolean,
  ): boolean => {
    if (sampleBytes >= MIN_SAMPLE_BYTES && sampleDuration >= MIN_SAMPLE_MS) {
      return true;
    }
    if (sampleBytes >= RELAXED_SAMPLE_BYTES) {
      return isPartial ? sampleDuration >= 500 : sampleDuration >= 150;
    }
    if (isTimedOut && sampleBytes > 0 && sampleDuration >= 1000) {
      return true;
    }
    return false;
  };

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  let bytes = 0;
  let headersOk = false;
  let status: number | undefined;
  let ttfbMs: number | undefined;
  const startedAt = performance.now();

  const reportPartial = (): SegmentSpeedMeasurement => {
    const duration = performance.now() - startedAt;
    if (options.signal?.aborted && !partialOnAbort) {
      return {
        speed: '未知',
        reachable: headersOk,
        status,
        bytes,
        durationMs: duration,
        ttfbMs,
        timedOut,
      };
    }
    if (!isSampleValid(bytes, duration, true, timedOut)) {
      return {
        speed: '未知',
        reachable: headersOk,
        status,
        bytes,
        durationMs: duration,
        ttfbMs,
        timedOut,
      };
    }
    return {
      speed: formatSpeed(bytes, duration),
      reachable: headersOk,
      status,
      bytes,
      durationMs: duration,
      ttfbMs,
      timedOut,
    };
  };

  try {
    const response = await fetch(
      appendSourceFragmentParam(options.sourceKey, segmentUrl),
      {
        signal: controller.signal,
        cache: 'no-store',
      },
    );
    ttfbMs = Math.max(1, Math.round(performance.now() - startedAt));
    status = response.status;
    if (!response.ok) {
      return {
        speed: '未知',
        reachable: false,
        status,
        bytes: 0,
        durationMs: performance.now() - startedAt,
        ttfbMs,
      };
    }
    headersOk = true;
    if (!response.body) {
      return {
        speed: '未知',
        reachable: true,
        status,
        bytes: 0,
        durationMs: performance.now() - startedAt,
        ttfbMs,
      };
    }

    const reader = response.body.getReader();

    while (bytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) bytes += value.byteLength;
    }
    const duration = performance.now() - startedAt;
    void reader.cancel().catch(() => undefined);

    if (!isSampleValid(bytes, duration, false, false)) {
      return {
        speed: '未知',
        reachable: true,
        status,
        bytes,
        durationMs: duration,
        ttfbMs,
        timedOut: false,
      };
    }
    return {
      speed: formatSpeed(bytes, duration),
      reachable: true,
      status,
      bytes,
      durationMs: duration,
      ttfbMs,
      timedOut: false,
    };
  } catch {
    if (headersOk && (timedOut || partialOnAbort)) {
      return reportPartial();
    }
    return {
      speed: '未知',
      reachable: false,
      status,
      bytes,
      durationMs: performance.now() - startedAt,
      ttfbMs,
      timedOut,
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

export async function measureSegmentLoadSpeed(
  segmentUrl: string,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    maxBytes?: number;
    partialOnAbort?: boolean;
    sourceKey?: string;
  } = {},
): Promise<string> {
  const result = await measureSegmentLoadSpeedDetailed(segmentUrl, options);
  return result.speed;
}
