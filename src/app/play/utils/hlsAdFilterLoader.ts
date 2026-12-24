import type { HlsConfig } from 'hls.js';

import { filterAdsFromM3U8, filterAdsFromM3U8Async } from '@/lib/ad-filter';
import { appendSourceFragmentParam } from '@/lib/media/fragment-url-params';

import {
  consumePrefetchedManifest,
  consumePrefetchedSegment,
} from './episodePrefetch';
import type { PrefetchClaim } from './fragmentPrefetcher';
import {
  type LoaderProtectionRuntime,
  type LoaderWatchersState,
  loadNativeWithUrgentHedge,
  serveClaimWithHedge,
} from './hlsLoaderProtection';
import type {
  AdFilterHlsLoaderDeps,
  HlsConstructor,
  HlsLoaderCallbacks,
  HlsLoaderConfiguration,
  HlsLoaderContext,
  HlsLoaderResponse,
  LoaderInternals,
} from './hlsLoaderTypes';
import { stripMpegTsPrefix } from './mpegTs';

export type { AdFilterHlsLoaderDeps } from './hlsLoaderTypes';

const DEFAULT_HEDGE_DELAY_MS = 4_500;
const DEFAULT_URGENT_NO_PROGRESS_TIMEOUT_MS = 8_000;

/**
 * 构造带去广告、内存预热直喂与对冲抗假死能力的自定义 hls.js loader：
 * - manifest / level 优先命中跨集内存预热缓存，并按去广告规则重写 m3u8 文本；
 * - fragment 优先命中慢源并发预取或跨集内存预热，自动剥离 mpegts 前缀；
 * - 急需分片保护与对冲竞速委托给 hlsLoaderProtection 模块执行。
 */
export function createAdFilterHlsLoader(
  Hls: HlsConstructor,
  deps: AdFilterHlsLoaderDeps,
) {
  const {
    blockAdEnabledRef,
    customAdFilterCodeRef,
    source,
    getSource,
    fragmentPrefetcher,
  } = deps;
  const resolveSource = () => getSource?.() ?? source;
  const perfNow =
    deps.perfNow ??
    (() =>
      typeof performance !== 'undefined' ? performance.now() : Date.now());
  const hedgeDelayMs =
    typeof deps.hedgeDelayMs === 'number'
      ? deps.hedgeDelayMs
      : DEFAULT_HEDGE_DELAY_MS;
  const noProgressTimeoutMs =
    typeof deps.noProgressTimeoutMs === 'number'
      ? deps.noProgressTimeoutMs
      : DEFAULT_URGENT_NO_PROGRESS_TIMEOUT_MS;

  const resolveFetchImpl = (): typeof fetch | undefined => {
    if (deps.fetchImpl) return deps.fetchImpl;
    return typeof fetch === 'function' ? fetch.bind(globalThis) : undefined;
  };

  return class CustomHlsJsLoader extends Hls.DefaultConfig.loader {
    constructor(config: HlsConfig) {
      let progressXhr: XMLHttpRequest | null = null;
      const watchers: LoaderWatchersState = {
        servingClaim: null,
        servingTimer: null,
        hedgeTimer: null,
        stallWatchdogTimer: null,
        hedgeController: null,
        onXhrProgress: null,
      };
      const xhrSetup: NonNullable<HlsConfig['xhrSetup']> = function (
        this: unknown,
        xhr,
        ...args
      ) {
        if (watchers.onXhrProgress) {
          progressXhr?.removeEventListener('progress', watchers.onXhrProgress);
          progressXhr = xhr;
          xhr.addEventListener('progress', watchers.onXhrProgress);
        }
        return config.xhrSetup?.call(this, xhr, ...args);
      };
      super({ ...config, xhrSetup });

      let loadGeneration = 0;
      let loadDeadline = Infinity;

      const internals = this as unknown as LoaderInternals;
      const lifecycleTarget = this as unknown as {
        abort?: (...args: unknown[]) => unknown;
        destroy?: (...args: unknown[]) => unknown;
      };

      const clearAuxiliaryWatchers = () => {
        if (watchers.onXhrProgress) {
          progressXhr?.removeEventListener('progress', watchers.onXhrProgress);
          progressXhr = null;
          watchers.onXhrProgress = null;
        }
        if (watchers.servingTimer) {
          clearTimeout(watchers.servingTimer);
          watchers.servingTimer = null;
        }
        if (watchers.hedgeTimer) {
          clearTimeout(watchers.hedgeTimer);
          watchers.hedgeTimer = null;
        }
        if (watchers.stallWatchdogTimer) {
          clearTimeout(watchers.stallWatchdogTimer);
          watchers.stallWatchdogTimer = null;
        }
        if (watchers.hedgeController) {
          watchers.hedgeController.abort();
          watchers.hedgeController = null;
        }
      };

      const releaseClaim = () => {
        clearAuxiliaryWatchers();
        if (watchers.servingClaim) {
          watchers.servingClaim.cancel();
          watchers.servingClaim = null;
          if (internals.stats) internals.stats.aborted = true;
        }
      };

      const rawAbort =
        typeof lifecycleTarget.abort === 'function'
          ? lifecycleTarget.abort.bind(this)
          : null;
      if (rawAbort) {
        lifecycleTarget.abort = (...args: unknown[]) => {
          loadGeneration += 1;
          releaseClaim();
          return rawAbort(...args);
        };
      }
      const rawDestroy =
        typeof lifecycleTarget.destroy === 'function'
          ? lifecycleTarget.destroy.bind(this)
          : null;
      if (rawDestroy) {
        lifecycleTarget.destroy = (...args: unknown[]) => {
          loadGeneration += 1;
          releaseClaim();
          return rawDestroy(...args);
        };
      }

      const nativeLoad = this.load.bind(this);
      let activeLoadGeneration = 0;
      const protectionRuntime: LoaderProtectionRuntime = {
        internals,
        watchers,
        isCancelled: () => activeLoadGeneration !== loadGeneration,
        getLoadDeadline: () => loadDeadline,
        perfNow,
        hedgeDelayMs,
        noProgressTimeoutMs,
        resolveFetchImpl,
        clearAuxiliaryWatchers,
        nativeLoad,
        rawAbort,
        notifyUrgentProgress: fragmentPrefetcher?.notifyUrgentProgress,
      };

      this.load = function (
        context: HlsLoaderContext,
        conf: unknown,
        callbacks: HlsLoaderCallbacks,
      ) {
        loadGeneration += 1;
        const currentGeneration = loadGeneration;
        activeLoadGeneration = currentGeneration;
        const isStaleLoad = () => currentGeneration !== loadGeneration;
        clearAuxiliaryWatchers();
        const loaderConf = conf as HlsLoaderConfiguration | undefined;
        const timeoutMs =
          loaderConf?.timeout ?? loaderConf?.loadPolicy?.maxLoadTimeMs ?? 0;
        loadDeadline = timeoutMs > 0 ? perfNow() + timeoutMs : Infinity;
        let prefetchClaim: PrefetchClaim | null = null;

        if (context.type === 'manifest' || context.type === 'level') {
          const onSuccess = callbacks.onSuccess;
          const cachedManifest = consumePrefetchedManifest(context.url);
          if (typeof onSuccess === 'function') {
            callbacks.onSuccess = function (
              response: HlsLoaderResponse,
              stats: unknown,
              ctx: HlsLoaderContext,
            ) {
              if (isStaleLoad()) return;
              if (
                !blockAdEnabledRef.current ||
                !response.data ||
                typeof response.data !== 'string'
              ) {
                return onSuccess(response, stats, ctx, null);
              }

              const activeSource = resolveSource();
              const resolvedBaseUrl =
                cachedManifest?.url || response.url || ctx.url;
              const customCode = customAdFilterCodeRef.current.trim();
              if (!customCode) {
                response.data = filterAdsFromM3U8(response.data, {
                  type: activeSource,
                  baseUrl: resolvedBaseUrl,
                });
                return onSuccess(response, stats, ctx, null);
              }

              const rawManifest = response.data;
              void filterAdsFromM3U8Async(rawManifest, {
                type: activeSource,
                baseUrl: resolvedBaseUrl,
                customCode,
                onCustomError: (error) => {
                  console.error(
                    '执行自定义去广告代码失败，使用默认规则:',
                    error,
                  );
                },
              })
                .then((filtered) => {
                  if (isStaleLoad()) return;
                  response.data = filtered;
                  onSuccess(response, stats, ctx, null);
                })
                .catch((error) => {
                  console.error('异步去广告过滤异常，回退默认规则:', error);
                  if (isStaleLoad()) return;
                  response.data = filterAdsFromM3U8(rawManifest, {
                    type: activeSource,
                    baseUrl: resolvedBaseUrl,
                  });
                  onSuccess(response, stats, ctx, null);
                });
            };
          }

          if (cachedManifest && internals.stats) {
            const stats = internals.stats;
            internals.context = context;
            internals.config = conf;
            internals.callbacks = callbacks;
            const now = perfNow();
            stats.loading.start = now;
            stats.loading.first = now;
            stats.loading.end = now;
            stats.loaded = stats.total = cachedManifest.text.length;
            stats.aborted = false;
            Promise.resolve().then(() => {
              if (isStaleLoad() || !internals.callbacks || !internals.stats) {
                return;
              }
              callbacks.onSuccess?.(
                {
                  url: cachedManifest.url,
                  data: cachedManifest.text,
                  code: 200,
                },
                stats,
                context,
                null,
              );
            });
            return;
          }
        } else if (context.type === 'media-fragment') {
          const rawUrl = context.url;
          if (fragmentPrefetcher && !context.rangeEnd) {
            prefetchClaim = fragmentPrefetcher.claim(rawUrl);
          }
          if (typeof context.url === 'string') {
            context.url = appendSourceFragmentParam(
              resolveSource(),
              context.url,
            );
          }
          if (!prefetchClaim && !context.rangeEnd) {
            const cachedSegment =
              consumePrefetchedSegment(rawUrl) ??
              consumePrefetchedSegment(context.url);
            if (cachedSegment) {
              prefetchClaim = {
                promise: Promise.resolve(cachedSegment),
                cancel: () => undefined,
                getProgress: () => ({
                  status: 'done',
                  startedAt: cachedSegment.startedAt,
                  firstByteAt: cachedSegment.firstByteAt,
                  lastProgressAt: cachedSegment.endAt,
                  receivedBytes: cachedSegment.bytes,
                }),
              };
            }
          }
          const onSuccess = callbacks.onSuccess;
          if (typeof onSuccess === 'function') {
            callbacks.onSuccess = function (
              response: HlsLoaderResponse,
              stats: unknown,
              ctx: HlsLoaderContext,
            ) {
              response.data = stripMpegTsPrefix(response.data);
              return onSuccess(response, stats, ctx, null);
            };
          }
        }

        if (prefetchClaim) {
          serveClaimWithHedge(
            protectionRuntime,
            prefetchClaim,
            context,
            conf,
            callbacks,
          );
          return;
        }
        loadNativeWithUrgentHedge(protectionRuntime, context, conf, callbacks);
      };
    }
  };
}
