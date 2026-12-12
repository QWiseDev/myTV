import type { DynamicBufferArtLike } from './dynamicBuffer';
import type {
  BufferMemoryPressure,
  BufferStrategy,
  DynamicBufferPlan,
} from './dynamicBufferPolicy';

const BUFFERING_NOTICE_DELAY_MS = 1_500;
const REBUFFER_TRIGGER_FORWARD_THRESHOLD_SEC = 2;
const REBUFFER_POLL_INTERVAL_MS = 500;
const REBUFFER_MAX_HOLD_MS = 15_000;
const REBUFFER_COOLDOWN_MS = 20_000;
const REBUFFER_USER_OVERRIDE_COOLDOWN_MS = 45_000;

interface RebufferHoldManager {
  isHoldActive: () => boolean;
  isProgrammaticPause: () => boolean;
  isProgrammaticPlay: () => boolean;
  clearBufferingNotice: () => void;
  resetNoticeMarker: () => void;
  cancelRebufferHold: (userOverride: boolean) => void;
  checkRebufferHoldProgress: () => void;
  maybeStartRebufferHold: (
    targetVideo: HTMLVideoElement | null | undefined,
    plan: DynamicBufferPlan,
  ) => boolean;
  scheduleBufferingNotice: () => void;
  releaseHoldIfDisallowed: () => void;
}

/**
 * 卡顿蓄水（rebuffer-hold）与缓冲提示状态机：
 * 在慢源且缓冲区见底时短暂暂停视频攒够安全余量再恢复播放，并管理防打扰冷却与提示文案。
 */
export function createRebufferHoldManager(deps: {
  art: DynamicBufferArtLike;
  now: () => number;
  isDisposed: () => boolean;
  hasRenderedPlayback: () => boolean;
  getStrategy: () => BufferStrategy;
  getMemoryPressure: () => BufferMemoryPressure;
  isLive: () => boolean;
  getEwmaThroughputBps: () => number | null;
  resolveArtVideo: (
    art: DynamicBufferArtLike,
  ) => HTMLVideoElement | null | undefined;
  getForwardBufferedSeconds: (
    video: HTMLVideoElement | null | undefined,
  ) => number;
  formatThroughput: (bps: number | null) => string | null;
  computeRebufferTargetSeconds: (input: {
    speedTier: DynamicBufferPlan['speedTier'];
    strategy: BufferStrategy;
    playbackRate: number;
    memoryPressure: BufferMemoryPressure;
    isLive: boolean;
    maxBufferLength: number;
    remainingDurationSeconds: number | null;
  }) => number;
  buildPlan: (currentNow: number) => DynamicBufferPlan;
  onRecompute: () => void;
}): RebufferHoldManager {
  let bufferingNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  let lastBufferingNoticeText = '';
  let rebufferHoldActive = false;
  let rebufferTargetSeconds = 0;
  let rebufferStartedAt = 0;
  let rebufferCooldownUntil = 0;
  let rebufferTimer: ReturnType<typeof setInterval> | null = null;
  let programmaticPauseInProgress = false;
  let programmaticPlayInProgress = false;

  const clearBufferingNotice = () => {
    if (bufferingNoticeTimer) {
      clearTimeout(bufferingNoticeTimer);
      bufferingNoticeTimer = null;
    }
    if (
      lastBufferingNoticeText &&
      deps.art.notice?.show === lastBufferingNoticeText
    ) {
      deps.art.notice.show = '';
    }
    lastBufferingNoticeText = '';
  };

  const cancelRebufferHold = (userOverride: boolean) => {
    const wasActive = rebufferHoldActive;
    rebufferHoldActive = false;
    rebufferTargetSeconds = 0;
    rebufferStartedAt = 0;
    if (rebufferTimer) {
      clearInterval(rebufferTimer);
      rebufferTimer = null;
    }
    if (userOverride) {
      rebufferCooldownUntil = deps.now() + REBUFFER_USER_OVERRIDE_COOLDOWN_MS;
    }
    if (wasActive) {
      clearBufferingNotice();
    }
  };

  const updateRebufferNotice = (forwardSec: number) => {
    if (!rebufferHoldActive || !deps.art.notice) return;
    const speedText = deps.formatThroughput(deps.getEwmaThroughputBps());
    const bufferedText = forwardSec.toFixed(1);
    const msg = speedText
      ? `网络较慢，正在缓冲至 ${rebufferTargetSeconds}s（已缓 ${bufferedText}s，约 ${speedText}），点击播放可立即继续`
      : `网络较慢，正在缓冲至 ${rebufferTargetSeconds}s（已缓 ${bufferedText}s），点击播放可立即继续`;
    if (
      !deps.art.notice.show ||
      deps.art.notice.show === lastBufferingNoticeText
    ) {
      lastBufferingNoticeText = msg;
      deps.art.notice.show = msg;
    }
  };

  const resumePlaybackProgrammatically = (
    targetVideo: HTMLVideoElement | null | undefined,
  ) => {
    if (targetVideo?.paused && typeof targetVideo.play === 'function') {
      programmaticPlayInProgress = true;
      Promise.resolve(targetVideo.play())
        .catch(() => undefined)
        .finally(() => {
          programmaticPlayInProgress = false;
        });
    }
  };

  const checkRebufferHoldProgress = () => {
    if (!rebufferHoldActive || deps.isDisposed()) return;
    const targetVideo = deps.resolveArtVideo(deps.art);
    if (!targetVideo || targetVideo.ended || targetVideo.seeking) {
      cancelRebufferHold(false);
      return;
    }
    const forwardSec = deps.getForwardBufferedSeconds(targetVideo);
    const elapsedMs = deps.now() - rebufferStartedAt;
    const reachedTarget = forwardSec >= rebufferTargetSeconds;
    const timedOut = elapsedMs >= REBUFFER_MAX_HOLD_MS;

    if (reachedTarget || timedOut) {
      cancelRebufferHold(false);
      rebufferCooldownUntil = deps.now() + REBUFFER_COOLDOWN_MS;
      resumePlaybackProgrammatically(targetVideo);
      if (reachedTarget && deps.art.notice) {
        const msg = `已缓冲 ${Math.floor(forwardSec)}s，恢复播放`;
        lastBufferingNoticeText = msg;
        deps.art.notice.show = msg;
      }
      return;
    }

    updateRebufferNotice(forwardSec);
  };

  const maybeStartRebufferHold = (
    targetVideo: HTMLVideoElement | null | undefined,
    plan: DynamicBufferPlan,
  ): boolean => {
    if (
      deps.isDisposed() ||
      rebufferHoldActive ||
      !deps.hasRenderedPlayback() ||
      !targetVideo ||
      targetVideo.paused ||
      targetVideo.seeking ||
      targetVideo.ended ||
      typeof targetVideo.pause !== 'function' ||
      typeof targetVideo.play !== 'function'
    ) {
      return false;
    }
    const currentNow = deps.now();
    if (currentNow < rebufferCooldownUntil) {
      return false;
    }
    const forwardSec = deps.getForwardBufferedSeconds(targetVideo);
    if (forwardSec >= REBUFFER_TRIGGER_FORWARD_THRESHOLD_SEC) {
      return false;
    }
    const duration = targetVideo.duration;
    const currentTime = targetVideo.currentTime;
    const remainingDurationSeconds =
      Number.isFinite(duration) &&
      duration > 0 &&
      Number.isFinite(currentTime) &&
      currentTime >= 0
        ? Math.max(0, duration - currentTime)
        : null;
    const target = deps.computeRebufferTargetSeconds({
      speedTier: plan.speedTier,
      strategy: deps.getStrategy(),
      playbackRate: targetVideo.playbackRate ?? 1,
      memoryPressure: deps.getMemoryPressure(),
      isLive: deps.isLive(),
      maxBufferLength: plan.maxBufferLength,
      remainingDurationSeconds,
    });
    if (target <= 0) {
      return false;
    }

    rebufferHoldActive = true;
    rebufferTargetSeconds = target;
    rebufferStartedAt = currentNow;
    if (bufferingNoticeTimer) {
      clearTimeout(bufferingNoticeTimer);
      bufferingNoticeTimer = null;
    }
    programmaticPauseInProgress = true;
    try {
      targetVideo.pause();
    } catch {
      rebufferHoldActive = false;
      rebufferTargetSeconds = 0;
      rebufferStartedAt = 0;
      programmaticPauseInProgress = false;
      return false;
    }
    programmaticPauseInProgress = false;

    updateRebufferNotice(forwardSec);
    if (rebufferTimer) {
      clearInterval(rebufferTimer);
    }
    rebufferTimer = setInterval(
      checkRebufferHoldProgress,
      REBUFFER_POLL_INTERVAL_MS,
    );
    deps.onRecompute();
    return true;
  };

  const scheduleBufferingNotice = () => {
    if (bufferingNoticeTimer || deps.isDisposed()) return;
    bufferingNoticeTimer = setTimeout(() => {
      bufferingNoticeTimer = null;
      if (deps.isDisposed()) return;
      const currentVideo = deps.resolveArtVideo(deps.art);
      if (
        !currentVideo ||
        currentVideo.paused ||
        currentVideo.seeking ||
        currentVideo.ended ||
        currentVideo.readyState >= 3
      ) {
        return;
      }
      const plan = deps.buildPlan(deps.now());
      const bufferedSec = deps
        .getForwardBufferedSeconds(currentVideo)
        .toFixed(1);
      const speedText = deps.formatThroughput(deps.getEwmaThroughputBps());
      const speedSuffix = speedText ? `，约 ${speedText}` : '';
      const msg = `正在缓冲（已缓 ${bufferedSec}s${speedSuffix}），预缓冲目标 ${plan.maxBufferLength}s`;
      if (
        deps.art.notice &&
        (!deps.art.notice.show ||
          deps.art.notice.show === lastBufferingNoticeText)
      ) {
        lastBufferingNoticeText = msg;
        deps.art.notice.show = msg;
      }
    }, BUFFERING_NOTICE_DELAY_MS);
  };

  const releaseHoldIfDisallowed = () => {
    if (
      rebufferHoldActive &&
      (deps.getMemoryPressure() !== 'low' ||
        deps.getStrategy() === 'balanced' ||
        deps.isLive())
    ) {
      const targetVideo = deps.resolveArtVideo(deps.art);
      cancelRebufferHold(false);
      resumePlaybackProgrammatically(targetVideo);
    }
  };

  return {
    isHoldActive: () => rebufferHoldActive,
    isProgrammaticPause: () => programmaticPauseInProgress,
    isProgrammaticPlay: () => programmaticPlayInProgress,
    clearBufferingNotice,
    resetNoticeMarker: () => {
      lastBufferingNoticeText = '';
    },
    cancelRebufferHold,
    checkRebufferHoldProgress,
    maybeStartRebufferHold,
    scheduleBufferingNotice,
    releaseHoldIfDisallowed,
  };
}
