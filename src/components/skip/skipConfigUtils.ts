import type { EpisodeSkipConfig, SkipSegment } from '@/lib/db.client';
import { safeJsonParse } from '@/lib/safe-storage';

import { secondsToTime, timeToSeconds } from './skipTimeFormat';
import type { SkipBatchSettings } from './types';

export function getEndingBatchTimeValues(
  endingSegment: SkipSegment | undefined,
  duration: number,
): {
  mode: 'remaining' | 'absolute';
  startSeconds: number | null;
  endSeconds: number | null;
} | null {
  if (!endingSegment) return null;
  if (endingSegment.mode === 'absolute') {
    return {
      mode: 'absolute',
      startSeconds: endingSegment.start,
      endSeconds: endingSegment.end,
    };
  }

  return {
    mode: 'remaining',
    startSeconds:
      typeof endingSegment.remainingTime === 'number'
        ? endingSegment.remainingTime
        : duration > 0
          ? Math.max(duration - endingSegment.start, 0)
          : null,
    endSeconds:
      duration > 0 && endingSegment.end < duration
        ? duration - endingSegment.end
        : null,
  };
}

/** 从 localStorage 读取全局自动跳过设置（脏数据安全回退默认值） */
export function readAutoSkipFlags(): {
  autoSkip: boolean;
  autoNextEpisode: boolean;
} {
  const savedEnableAutoSkip =
    typeof window !== 'undefined'
      ? localStorage.getItem('enableAutoSkip')
      : null;
  const savedEnableAutoNextEpisode =
    typeof window !== 'undefined'
      ? localStorage.getItem('enableAutoNextEpisode')
      : null;
  return {
    autoSkip: safeJsonParse(savedEnableAutoSkip, false),
    autoNextEpisode: safeJsonParse(savedEnableAutoNextEpisode, true),
  };
}

/** 校验并从批量表单构造 SkipSegment 列表；非法输入返回错误信息 */
export function buildBatchSkipSegments(
  batchSettings: SkipBatchSettings,
  duration: number,
): { ok: true; segments: SkipSegment[] } | { ok: false; error: string } {
  const segments: SkipSegment[] = [];

  if (batchSettings.openingStart && batchSettings.openingEnd) {
    const start = timeToSeconds(batchSettings.openingStart);
    const end = timeToSeconds(batchSettings.openingEnd);

    if (start >= end) {
      return { ok: false, error: '片头开始时间必须小于结束时间' };
    }

    segments.push({
      start,
      end,
      type: 'opening',
      title: '片头',
      autoSkip: batchSettings.autoSkip,
    });
  }

  if (batchSettings.endingStart) {
    const endingStartSeconds = timeToSeconds(batchSettings.endingStart);

    if (batchSettings.endingMode === 'remaining') {
      const actualStartSeconds = Math.max(0, duration - endingStartSeconds);
      segments.push({
        start: actualStartSeconds,
        end: batchSettings.endingEnd
          ? duration - timeToSeconds(batchSettings.endingEnd)
          : duration,
        type: 'ending',
        title: `剩余${batchSettings.endingStart}时跳转下一集`,
        autoSkip: batchSettings.autoSkip,
        autoNextEpisode: batchSettings.autoNextEpisode,
        mode: 'remaining',
        remainingTime: endingStartSeconds,
      });
    } else {
      const actualStartSeconds = endingStartSeconds;
      const actualEndSeconds = batchSettings.endingEnd
        ? timeToSeconds(batchSettings.endingEnd)
        : duration;

      if (actualStartSeconds >= actualEndSeconds) {
        return { ok: false, error: '片尾开始时间必须小于结束时间' };
      }

      segments.push({
        start: actualStartSeconds,
        end: actualEndSeconds,
        type: 'ending',
        title: '片尾',
        autoSkip: batchSettings.autoSkip,
        autoNextEpisode: batchSettings.autoNextEpisode,
        mode: 'absolute',
      });
    }
  }

  if (segments.length === 0) {
    return { ok: false, error: '请至少设置片头或片尾时间' };
  }

  return { ok: true, segments };
}

/** 将 remaining 模式的片尾配置按当前视频时长解析为实际起止秒数 */
export function resolveActualSegments(
  skipConfig: EpisodeSkipConfig | null,
  duration: number,
): SkipSegment[] {
  if (!skipConfig?.segments) return [];

  return skipConfig.segments.map((seg) => {
    if (
      seg.type === 'ending' &&
      seg.mode === 'remaining' &&
      seg.remainingTime &&
      duration > 0
    ) {
      return {
        ...seg,
        start: duration - seg.remainingTime,
        end: duration,
      };
    }
    return seg;
  });
}

/** 根据已保存的剧集跳过配置回填批量设置表单 */
export function mapSkipConfigToBatchSettings(
  prev: SkipBatchSettings,
  skipConfig: EpisodeSkipConfig | null,
  duration: number,
): SkipBatchSettings {
  const openingSegment = skipConfig?.segments.find(
    (segment) => segment.type === 'opening',
  );
  const endingValues = getEndingBatchTimeValues(
    skipConfig?.segments.find((segment) => segment.type === 'ending'),
    duration,
  );

  return {
    ...prev,
    openingStart: openingSegment ? secondsToTime(openingSegment.start) : '0:00',
    openingEnd: openingSegment ? secondsToTime(openingSegment.end) : '1:30',
    endingStart:
      endingValues?.startSeconds !== null &&
      endingValues?.startSeconds !== undefined
        ? secondsToTime(endingValues.startSeconds)
        : '2:00',
    endingEnd:
      endingValues?.endSeconds !== null &&
      endingValues?.endSeconds !== undefined
        ? secondsToTime(endingValues.endSeconds)
        : '',
    endingMode: endingValues?.mode || 'remaining',
  };
}
