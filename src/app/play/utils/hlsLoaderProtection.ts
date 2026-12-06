import { fetchFragmentWithStallWatchdog } from './fragmentFetch';
import type { PrefetchClaim } from './fragmentPrefetcher';
import {
  type HlsLoaderCallbacks,
  type HlsLoaderContext,
  type LoaderInternals,
  populateStatsFromFragment,
  unrefTimerIfPossible,
} from './hlsLoaderTypes';

export interface LoaderWatchersState {
  servingClaim: PrefetchClaim | null;
  servingTimer: ReturnType<typeof setTimeout> | null;
  hedgeTimer: ReturnType<typeof setTimeout> | null;
  stallWatchdogTimer: ReturnType<typeof setTimeout> | null;
  hedgeController: AbortController | null;
  onXhrProgress: ((event: ProgressEvent) => void) | null;
}

export interface LoaderProtectionRuntime {
  internals: LoaderInternals;
  watchers: LoaderWatchersState;
  isCancelled: () => boolean;
  getLoadDeadline: () => number;
  perfNow: () => number;
  hedgeDelayMs: number;
  noProgressTimeoutMs: number;
  resolveFetchImpl: () => typeof fetch | undefined;
  clearAuxiliaryWatchers: () => void;
  nativeLoad: (
    context: HlsLoaderContext,
    conf: unknown,
    callbacks: HlsLoaderCallbacks,
  ) => void;
  rawAbort: (() => unknown) | null;
  notifyUrgentProgress?: (sn?: number) => void;
}

/**
 * 急需媒体分片保护器：
 * 在 hls.js 原生 XHR 加载外叠加无进展看门狗与超时对冲竞速，避免单条 TCP 假死卡死起播或拖动。
 */
export function loadNativeWithUrgentHedge(
  rt: LoaderProtectionRuntime,
  context: HlsLoaderContext,
  conf: unknown,
  callbacks: HlsLoaderCallbacks,
): void {
  if (
    context.type !== 'media-fragment' ||
    context.rangeEnd ||
    typeof context.url !== 'string'
  ) {
    rt.nativeLoad(context, conf, callbacks);
    return;
  }

  const targetUrl = context.url;
  const fragSn =
    typeof context.frag?.sn === 'number' ? context.frag.sn : undefined;
  let settled = false;
  let pendingNativeFailure: (() => void) | null = null;
  let notifiedUrgentProgress = false;
  let lastLoadedBytes = 0;
  let lastProgressAt = rt.perfNow();

  const origOnSuccess = callbacks.onSuccess;
  const origOnError = callbacks.onError;
  const origOnTimeout = callbacks.onTimeout;
  const origOnAbort = callbacks.onAbort;
  const origOnProgress = callbacks.onProgress;

  const finish = () => {
    if (settled) return false;
    settled = true;
    rt.clearAuxiliaryWatchers();
    return true;
  };

  const armNoProgressWatchdog = () => {
    if (rt.watchers.stallWatchdogTimer) {
      clearTimeout(rt.watchers.stallWatchdogTimer);
      rt.watchers.stallWatchdogTimer = null;
    }
    const waitMs = Math.min(
      rt.noProgressTimeoutMs > 0 ? rt.noProgressTimeoutMs : Infinity,
      rt.getLoadDeadline() - rt.perfNow(),
    );
    if (!Number.isFinite(waitMs)) return;
    rt.watchers.stallWatchdogTimer = setTimeout(() => {
      rt.watchers.stallWatchdogTimer = null;
      if (!finish()) return;
      rt.rawAbort?.();
      origOnTimeout?.(rt.internals.stats, context, null);
    }, waitMs);
    unrefTimerIfPossible(rt.watchers.stallWatchdogTimer);
  };

  const recordProgress = () => {
    if (settled || rt.isCancelled()) return;
    lastProgressAt = rt.perfNow();
    armNoProgressWatchdog();
    if (!notifiedUrgentProgress) {
      notifiedUrgentProgress = true;
      rt.notifyUrgentProgress?.(fragSn);
    }
  };

  const fetchImpl = rt.resolveFetchImpl();
  const scheduleNativeHedge = (delayMs: number) => {
    if (!fetchImpl || rt.hedgeDelayMs <= 0) return;
    rt.watchers.hedgeTimer = setTimeout(() => {
      rt.watchers.hedgeTimer = null;
      if (settled || rt.isCancelled()) return;
      if (
        lastLoadedBytes > 0 &&
        rt.perfNow() - lastProgressAt < rt.hedgeDelayMs
      ) {
        const remain = Math.max(
          200,
          rt.hedgeDelayMs - (rt.perfNow() - lastProgressAt),
        );
        scheduleNativeHedge(remain);
        return;
      }
      const controller = new AbortController();
      rt.watchers.hedgeController = controller;
      void fetchFragmentWithStallWatchdog(targetUrl, {
        fetchImpl,
        signal: controller.signal,
        noProgressTimeoutMs: rt.noProgressTimeoutMs,
        maxLoadTimeMs: Number.isFinite(rt.getLoadDeadline()) ? 0 : 45_000,
        perfNow: rt.perfNow,
        mode: 'cors',
        credentials: 'same-origin',
        onProgress: (loaded) => {
          if (loaded > 0) recordProgress();
        },
      })
        .then((hedged) => {
          if (rt.isCancelled() || !finish()) return;
          rt.rawAbort?.();
          const stats = rt.internals.stats;
          if (stats) {
            stats.aborted = false;
            populateStatsFromFragment(stats, hedged);
          }
          origOnSuccess?.(
            { url: hedged.url, data: hedged.data, code: 200 },
            stats,
            context,
            null,
          );
        })
        .catch(() => {
          if (settled || rt.isCancelled()) return;
          rt.watchers.hedgeController = null;
          if (pendingNativeFailure && finish()) pendingNativeFailure();
        });
    }, delayMs);
    unrefTimerIfPossible(rt.watchers.hedgeTimer);
  };

  const recordNativeProgress = (loaded: number) => {
    if (loaded > lastLoadedBytes) {
      lastLoadedBytes = loaded;
      recordProgress();
    }
  };
  rt.watchers.onXhrProgress = (event) => recordNativeProgress(event.loaded);

  const handleNativeFailure = (report: () => void) => {
    if (settled || rt.isCancelled()) return;
    if (rt.watchers.hedgeController) {
      pendingNativeFailure = report;
    } else if (finish()) {
      report();
    }
  };

  const wrappedCallbacks: HlsLoaderCallbacks = {
    ...callbacks,
    onProgress: (stats, ctx, data, networkDetails) => {
      if (settled || rt.isCancelled()) return;
      const loaded =
        stats && typeof stats === 'object'
          ? Number((stats as { loaded?: unknown }).loaded ?? 0)
          : 0;
      recordNativeProgress(loaded);
      origOnProgress?.(stats, ctx, data, networkDetails);
    },
    onSuccess: (response, stats, ctx, networkDetails) => {
      if (rt.isCancelled() || !finish()) return;
      origOnSuccess?.(response, stats, ctx, networkDetails);
    },
    onError: (response, ctx, networkDetails, stats) => {
      handleNativeFailure(() =>
        origOnError?.(response, ctx, networkDetails, stats),
      );
    },
    onTimeout: (stats, ctx, networkDetails) => {
      handleNativeFailure(() => origOnTimeout?.(stats, ctx, networkDetails));
    },
    onAbort: (stats, ctx, networkDetails) => {
      if (!finish()) return;
      origOnAbort?.(stats, ctx, networkDetails);
    },
  };

  armNoProgressWatchdog();
  scheduleNativeHedge(rt.hedgeDelayMs);
  rt.nativeLoad(context, conf, wrappedCallbacks);
}

/**
 * 从预取凭证交付分片：支持整体超时、在途停滞对冲竞速，以及双路失败后平滑回退原生加载。
 */
export function serveClaimWithHedge(
  rt: LoaderProtectionRuntime,
  claim: PrefetchClaim,
  context: HlsLoaderContext,
  conf: unknown,
  callbacks: HlsLoaderCallbacks,
): void {
  const stats = rt.internals.stats;
  if (!stats) {
    claim.cancel();
    rt.nativeLoad(context, conf, callbacks);
    return;
  }

  rt.internals.context = context;
  rt.internals.config = conf;
  rt.internals.callbacks = callbacks;
  stats.loading.start = rt.perfNow();
  stats.loading.first = 0;
  stats.loaded = 0;
  stats.aborted = false;
  rt.watchers.servingClaim = claim;

  const remainingMs = rt.getLoadDeadline() - rt.perfNow();
  let settled = false;
  let claimFailed = false;

  if (Number.isFinite(remainingMs)) {
    rt.watchers.servingTimer = setTimeout(() => {
      if (settled || rt.isCancelled()) return;
      settled = true;
      rt.clearAuxiliaryWatchers();
      rt.watchers.servingClaim = null;
      claim.cancel();
      callbacks.onTimeout?.(stats, context, null);
    }, remainingMs);
    unrefTimerIfPossible(rt.watchers.servingTimer);
  }

  const deliverSuccess = (fragment: {
    url: string;
    data: ArrayBuffer;
    bytes: number;
    startedAt: number;
    firstByteAt: number;
    endAt: number;
  }) => {
    if (settled) return;
    settled = true;
    rt.clearAuxiliaryWatchers();
    rt.watchers.servingClaim = null;
    if (rt.isCancelled() || !rt.internals.callbacks || !rt.internals.stats) {
      return;
    }
    populateStatsFromFragment(stats, fragment);
    callbacks.onSuccess?.(
      { url: fragment.url, data: fragment.data, code: 200 },
      stats,
      context,
      null,
    );
  };

  const retryIfBothFailed = () => {
    if (
      settled ||
      rt.isCancelled() ||
      !claimFailed ||
      rt.watchers.hedgeController
    ) {
      return;
    }
    settled = true;
    rt.clearAuxiliaryWatchers();
    rt.watchers.servingClaim = null;
    if (rt.perfNow() >= rt.getLoadDeadline()) {
      callbacks.onTimeout?.(stats, context, null);
      return;
    }
    stats.loading.start = 0;
    stats.loading.first = 0;
    stats.loading.end = 0;
    stats.aborted = false;
    rt.internals.context = null;
    rt.internals.config = null;
    rt.internals.callbacks = null;
    loadNativeWithUrgentHedge(rt, context, conf, callbacks);
  };

  const fetchImpl = rt.resolveFetchImpl();
  const progressNow = claim.getProgress?.();
  const shouldArmClaimHedge =
    Boolean(fetchImpl) &&
    rt.hedgeDelayMs > 0 &&
    typeof context.url === 'string' &&
    (!progressNow || progressNow.status === 'loading');

  if (shouldArmClaimHedge && fetchImpl && context.url) {
    const hedgeUrl = context.url;
    const scheduleClaimHedge = (delayMs: number) => {
      rt.watchers.hedgeTimer = setTimeout(() => {
        rt.watchers.hedgeTimer = null;
        if (settled || rt.isCancelled()) return;
        const latest = claim.getProgress?.();
        if (latest && latest.status === 'done') return;
        if (
          latest &&
          latest.firstByteAt > 0 &&
          rt.perfNow() - latest.lastProgressAt < rt.hedgeDelayMs
        ) {
          const remain = Math.max(
            200,
            rt.hedgeDelayMs - (rt.perfNow() - latest.lastProgressAt),
          );
          scheduleClaimHedge(remain);
          return;
        }
        const controller = new AbortController();
        rt.watchers.hedgeController = controller;
        void fetchFragmentWithStallWatchdog(hedgeUrl, {
          fetchImpl,
          signal: controller.signal,
          noProgressTimeoutMs: rt.noProgressTimeoutMs,
          maxLoadTimeMs: Number.isFinite(rt.getLoadDeadline()) ? 0 : 45_000,
          perfNow: rt.perfNow,
          mode: 'cors',
          credentials: 'same-origin',
        })
          .then((hedged) => {
            if (settled || rt.isCancelled()) return;
            claim.cancel();
            deliverSuccess(hedged);
          })
          .catch(() => {
            if (settled || rt.isCancelled()) return;
            rt.watchers.hedgeController = null;
            retryIfBothFailed();
          });
      }, delayMs);
      unrefTimerIfPossible(rt.watchers.hedgeTimer);
    };
    scheduleClaimHedge(rt.hedgeDelayMs);
  }

  claim.promise.then(
    (fragment) => {
      deliverSuccess(fragment);
    },
    () => {
      claimFailed = true;
      retryIfBothFailed();
    },
  );
}
