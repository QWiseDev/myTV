/**
 * 动态缓冲测速提示与持久化历史追踪器：
 * 统一管理同标签页内存级速度提示（sourceSpeedHints）与跨会话持久化历史（sourceSpeedHistory）
 * 的热启动恢复与增量刷盘，将测速持久化职责从 installDynamicBuffer 主控函数剥离。
 */

import type { DynamicBufferHlsTelemetryState } from './dynamicBufferHls';
import { classifySourceSpeedTier } from './dynamicBufferPolicy';
import {
  getSourceSpeedHistory,
  isSourceHistoricallySlow,
  recordSourceSpeedSession,
} from './sourceSpeedHistory';

const SOURCE_SPEED_HINT_TTL_MS = 10 * 60 * 1000;
const MAX_SOURCE_SPEED_HINTS = 50;

interface SourceSpeedHintEntry {
  ewmaSpeedRatio: number;
  ewmaTtfbMs: number | null;
  updatedAt: number;
}

const sourceSpeedHints = new Map<string, SourceSpeedHintEntry>();

export function clearDynamicBufferSpeedHints(): void {
  sourceSpeedHints.clear();
}

export function resolveSpeedHintKey(
  sourceKey?: string,
  streamUrl?: string,
): string | null {
  let host = '';
  if (streamUrl) {
    try {
      host = new URL(streamUrl).hostname;
    } catch {
      /* ignore invalid url */
    }
  }
  const source = sourceKey?.trim() || '';
  if (!source && !host) return null;
  return `${source}::${host}`;
}

function saveSourceSpeedHint(
  key: string | null,
  entry: SourceSpeedHintEntry,
): void {
  if (!key) return;
  if (sourceSpeedHints.has(key)) {
    sourceSpeedHints.delete(key);
  } else if (sourceSpeedHints.size >= MAX_SOURCE_SPEED_HINTS) {
    const oldestKey = sourceSpeedHints.keys().next().value;
    if (oldestKey) sourceSpeedHints.delete(oldestKey);
  }
  sourceSpeedHints.set(key, entry);
}

export function createBufferSpeedTracker(deps: {
  telemetry: DynamicBufferHlsTelemetryState;
  now: () => number;
  getSourceKey?: () => string;
  getStreamUrl?: () => string;
  getPlaybackRate: () => number;
}) {
  const { telemetry, now, getSourceKey, getStreamUrl, getPlaybackRate } = deps;

  let historySourceKey: string | null = null;
  let sessionStallCount = 0;
  let sessionPlayedSeconds = 0;
  let flushedSampleCount = 0;
  let flushedStallCount = 0;
  let flushedPlayedSeconds = 0;
  let lastObservedMediaTime: number | null = null;

  return {
    resetSession() {
      sessionStallCount = 0;
      sessionPlayedSeconds = 0;
      flushedSampleCount = 0;
      flushedStallCount = 0;
      flushedPlayedSeconds = 0;
      lastObservedMediaTime = null;
    },
    startSession() {
      historySourceKey = getSourceKey?.()?.trim() || null;
      const hintKey = resolveSpeedHintKey(getSourceKey?.(), getStreamUrl?.());
      const hint = hintKey ? sourceSpeedHints.get(hintKey) : undefined;
      const historyNow = now();
      if (
        !(hint && historyNow - hint.updatedAt <= SOURCE_SPEED_HINT_TTL_MS) &&
        isSourceHistoricallySlow(historySourceKey, historyNow)
      ) {
        const history = getSourceSpeedHistory(historySourceKey, historyNow);
        telemetry.ewmaSpeedRatio = Math.min(history?.speedRatio ?? 2, 2);
        telemetry.ewmaTtfbMs = history?.ttfbMs ?? null;
        telemetry.sampleCount = 1;
      } else if (hint && now() - hint.updatedAt <= SOURCE_SPEED_HINT_TTL_MS) {
        const hintTier = classifySourceSpeedTier({
          ewmaSpeedRatio: hint.ewmaSpeedRatio,
          inFlightSlowRatio: null,
          ewmaTtfbMs: hint.ewmaTtfbMs,
          recentStallsCount: 0,
          playbackRate: getPlaybackRate(),
          sampleCount: 1,
        });
        if (hintTier === 'slow' || hintTier === 'very_slow') {
          telemetry.ewmaSpeedRatio = hint.ewmaSpeedRatio;
          telemetry.ewmaTtfbMs = hint.ewmaTtfbMs;
          telemetry.sampleCount = 1;
        }
      }
    },
    persistSpeedHint(currentNow: number) {
      if (telemetry.ewmaSpeedRatio === null) return;
      const hintKey = resolveSpeedHintKey(getSourceKey?.(), getStreamUrl?.());
      saveSourceSpeedHint(hintKey, {
        ewmaSpeedRatio: telemetry.ewmaSpeedRatio,
        ewmaTtfbMs: telemetry.ewmaTtfbMs,
        updatedAt: currentNow,
      });
    },
    recordStall() {
      sessionStallCount += 1;
    },
    observeMediaTime(video: HTMLVideoElement | null | undefined) {
      if (!video || video.seeking) {
        lastObservedMediaTime = null;
        return;
      }
      const current = video.currentTime;
      if (!Number.isFinite(current)) return;
      if (lastObservedMediaTime !== null && !video.paused) {
        const delta = current - lastObservedMediaTime;
        if (delta > 0 && delta <= 3) {
          sessionPlayedSeconds += delta;
        }
      }
      lastObservedMediaTime = current;
    },
    resetObservedMediaTime() {
      lastObservedMediaTime = null;
    },
    flushHistory() {
      if (!historySourceKey || telemetry.isLive) return;
      const newSamples = telemetry.realSampleCount - flushedSampleCount;
      const newStalls = sessionStallCount - flushedStallCount;
      const newPlayedSeconds = sessionPlayedSeconds - flushedPlayedSeconds;
      if (newSamples <= 0 && newStalls <= 0 && newPlayedSeconds < 5) return;
      const currentNow = now();
      recordSourceSpeedSession(
        historySourceKey,
        {
          speedRatio: newSamples > 0 ? telemetry.ewmaSpeedRatio : null,
          ttfbMs: newSamples > 0 ? telemetry.ewmaTtfbMs : null,
          throughputBps: newSamples > 0 ? telemetry.ewmaThroughputBps : null,
          newSamples: Math.max(0, newSamples),
          newStalls: Math.max(0, newStalls),
          newPlayedSeconds: Math.max(0, newPlayedSeconds),
        },
        currentNow,
      );
      flushedSampleCount = telemetry.realSampleCount;
      flushedStallCount = sessionStallCount;
      flushedPlayedSeconds = sessionPlayedSeconds;
      telemetry.lastHistoryFlushAt = currentNow;
    },
  };
}
