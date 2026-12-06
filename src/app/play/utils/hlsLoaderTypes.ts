import type { MutableRefObject } from 'react';

import type { PrefetchClaim } from './fragmentPrefetcher';

export type HlsConstructor = typeof import('hls.js').default;

export type HlsLoaderContext = {
  type?: string;
  url?: string;
  rangeStart?: number;
  rangeEnd?: number;
  frag?: { sn?: number | string };
};

export type HlsLoaderResponse = {
  url?: string;
  data?: unknown;
  code?: number;
};

export type HlsLoaderStats = {
  aborted: boolean;
  loaded: number;
  total: number;
  bwEstimate: number;
  loading: { start: number; first: number; end: number };
};

export type HlsLoaderCallbacks = {
  onSuccess?: (
    response: HlsLoaderResponse,
    stats: unknown,
    context: HlsLoaderContext,
    networkDetails: unknown,
  ) => void;
  onError?: (
    response: { code: number; text: string },
    context: HlsLoaderContext,
    networkDetails: unknown,
    stats: unknown,
  ) => void;
  onTimeout?: (
    stats: unknown,
    context: HlsLoaderContext,
    networkDetails: unknown,
  ) => void;
  onAbort?: (
    stats: unknown,
    context: HlsLoaderContext,
    networkDetails: unknown,
  ) => void;
  onProgress?: (
    stats: unknown,
    context: HlsLoaderContext,
    data: unknown,
    networkDetails: unknown,
  ) => void;
};

export type HlsLoaderConfiguration = {
  timeout?: number;
  loadPolicy?: { maxLoadTimeMs?: number };
};

/** hls.js BaseLoader 的内部字段：从预取缓存或对冲请求交付时需要按原生 loader 的方式维护 */
export type LoaderInternals = {
  stats: HlsLoaderStats | null;
  context: HlsLoaderContext | null;
  config: unknown;
  callbacks: HlsLoaderCallbacks | null;
};

export interface AdFilterHlsLoaderDeps {
  /** 是否启用去广告（实时读取，开关切换后对新请求立即生效） */
  blockAdEnabledRef: MutableRefObject<boolean>;
  /** 自定义去广告规则代码（异步加载，可能为空字符串） */
  customAdFilterCodeRef: MutableRefObject<string>;
  /** 当前源标识，用于选择对应的去广告规则 */
  source: string;
  /** 动态读取当前源标识（切源复用播放器实例时优先使用） */
  getSource?: () => string;
  /** 慢源并发预取器：命中时直接从缓存交付分片，并在首片首字节到达时提前解除让路 */
  fragmentPrefetcher?: {
    claim: (url: string | undefined | null) => PrefetchClaim | null;
    notifyUrgentProgress?: (sn?: number) => void;
  } | null;
  /** 可选自定义 fetch（主要用于单测注入对冲请求） */
  fetchImpl?: typeof fetch;
  /** 可选时钟注入（单测用） */
  perfNow?: () => number;
  /** 急需分片超过该时长无进展时发起对冲请求（毫秒）；<=0 关闭，默认 4500ms */
  hedgeDelayMs?: number;
  /** 急需分片连续无新字节的硬中断超时（毫秒）；<=0 关闭，默认 8000ms */
  noProgressTimeoutMs?: number;
}

export function unrefTimerIfPossible(
  timer: ReturnType<typeof setTimeout>,
): void {
  if (
    typeof timer === 'object' &&
    timer !== null &&
    'unref' in timer &&
    typeof (timer as { unref?: unknown }).unref === 'function'
  ) {
    (timer as { unref: () => void }).unref();
  }
}

export function populateStatsFromFragment(
  stats: HlsLoaderStats,
  fragment: {
    startedAt: number;
    firstByteAt: number;
    endAt: number;
    bytes: number;
  },
): void {
  stats.loading.start = fragment.startedAt;
  stats.loading.first = fragment.firstByteAt;
  stats.loading.end = fragment.endAt;
  stats.loaded = stats.total = fragment.bytes;
  const transferMs = Math.max(1, fragment.endAt - fragment.firstByteAt);
  stats.bwEstimate = (fragment.bytes * 8000) / transferMs;
}
