import { MutableRefObject, useEffect, useRef } from 'react';

import { generateStorageKey } from '@/lib/db.client';
import type { PlayRecord } from '@/lib/types';

import type { ArtPlayerLike } from '../utils/danmakuRuntime';
import { clampRestoreTime } from '../utils/playerSwitch';
import type { PlaySessionTransitions } from '../utils/playSession';

interface UsePlayRecordSyncOptions {
  currentSource: string | null;
  currentId: string | null;
  totalEpisodes: number;
  playRecords: Record<string, PlayRecord> | null;
  currentEpisodeIndexRef: MutableRefObject<number>;
  isEpisodeChangingRef: MutableRefObject<boolean>;
  setCurrentEpisodeIndex: (index: number) => void;
  playRecordKeyRef: MutableRefObject<string | null>;
  playRecordAppliedRef: MutableRefObject<boolean>;
  artPlayerRef?: MutableRefObject<ArtPlayerLike | null>;
  // 记录恢复标记与续播点统一通过状态迁移方法读写
  transitions: Pick<
    PlaySessionTransitions,
    | 'beginRecordRestore'
    | 'finishRecordRestore'
    | 'endRecordRestoreFlag'
    | 'isRestoringFromRecord'
    | 'isSourceSwitching'
  >;
}

interface ShouldRestorePlayRecordTimeOptions {
  targetTime: number;
  isRestoringFromRecord: boolean;
  isEpisodeChanging: boolean;
  isSourceChanging: boolean;
  isSameEpisodeRecord: boolean;
}

export function shouldRestorePlayRecordTime({
  targetTime,
  isRestoringFromRecord,
  isEpisodeChanging,
  isSourceChanging,
  isSameEpisodeRecord,
}: ShouldRestorePlayRecordTimeOptions): boolean {
  if (typeof targetTime !== 'number' || targetTime <= 0) {
    return false;
  }

  return (
    isRestoringFromRecord ||
    (!isSourceChanging && (isSameEpisodeRecord || !isEpisodeChanging))
  );
}

/**
 * 负责在页面初始化时同步播放记录，避免切换集数时被旧记录覆盖。
 */
export const usePlayRecordSync = ({
  currentSource,
  currentId,
  totalEpisodes,
  playRecords,
  currentEpisodeIndexRef,
  isEpisodeChangingRef,
  setCurrentEpisodeIndex,
  playRecordKeyRef,
  playRecordAppliedRef,
  artPlayerRef,
  transitions,
}: UsePlayRecordSyncOptions) => {
  // 使用 useRef 来跟踪上次应用的播放记录，避免引用变化导致的重复处理
  const lastRecordRef = useRef<{ key: string; record: PlayRecord } | null>(
    null,
  );

  useEffect(() => {
    if (!currentSource || !currentId || !playRecords || totalEpisodes <= 0) {
      return;
    }

    try {
      const key = generateStorageKey(currentSource, currentId);
      const record = playRecords[key];

      const lastEntry = lastRecordRef.current;
      const lastRecord = lastEntry?.key === key ? lastEntry.record : undefined;

      // 仅比较关键字段，避免每次渲染深拷贝与 JSON.stringify
      if (
        lastRecord &&
        record &&
        lastRecord.index === record.index &&
        lastRecord.play_time === record.play_time &&
        lastRecord.save_time === record.save_time
      ) {
        return;
      }

      lastRecordRef.current = record ? { key, record } : null;

      const previousKey = playRecordKeyRef.current;
      if (previousKey !== key) {
        playRecordKeyRef.current = key;
        // 同会话内换源（此前已有已绑定的片源或正处于换源中）不再套用目标源的历史旧记录，
        // 避免新源记录晚于 video:canplay 返回时把正在播放的进度拉回前面或切回旧集数。
        playRecordAppliedRef.current =
          previousKey !== null || transitions.isSourceSwitching();
      }

      if (playRecordAppliedRef.current) {
        return;
      }

      if (!record) {
        // 已确认当前片源尚无历史记录：标记已同步，避免稍后首次保存进度触发 playRecordsUpdated 时反向回拉。
        playRecordAppliedRef.current = true;
        return;
      }

      const targetIndex = record.index - 1;
      const targetTime = record.play_time;
      const isValidTargetEpisode =
        targetIndex >= 0 && targetIndex < totalEpisodes;
      const isSameEpisodeRecord =
        targetIndex === currentEpisodeIndexRef.current;

      if (isValidTargetEpisode && !isSameEpisodeRecord) {
        transitions.beginRecordRestore();
        setCurrentEpisodeIndex(targetIndex);
      }

      // 首次挂载时 useEpisodeDanmuSync 会先标记一次“集数切换”以装载 URL。
      // 如果播放记录正好是当前集，仍应恢复进度，否则刷新首集会从头播放。
      const shouldRestoreTime = shouldRestorePlayRecordTime({
        targetTime,
        isRestoringFromRecord: transitions.isRestoringFromRecord(),
        isEpisodeChanging: isEpisodeChangingRef.current,
        isSourceChanging: transitions.isSourceSwitching(),
        isSameEpisodeRecord,
      });

      if (shouldRestoreTime) {
        // shouldRestoreTime 已保证 targetTime > 0，会同时写入续播点
        transitions.beginRecordRestore(targetTime);

        // 仅当播放器当前已在播放目标集时才尝试即时 seek；
        // 若即将切换到其他集，必须保留续播点交由目标集的 video:canplay 消费，
        // 避免误 seek 旧集并提前清空续播点导致目标集从 00:00 起播。
        if (isSameEpisodeRecord && artPlayerRef?.current) {
          const player = artPlayerRef.current;

          const duration =
            player.duration ||
            player.video?.duration ||
            player?.$video?.duration ||
            0;

          if (player.video || player.$video) {
            const target = clampRestoreTime(targetTime, duration);

            try {
              const videoElement = player.video || player.$video;
              // 跳往未缓冲区间时浏览器会同步把 readyState 降为 1，
              // 必须以 seek 前后的就绪态共同判定，避免 resumeTimeRef 滞留到后续卡顿 canplay 才误触发回跳。
              const readyStateBeforeSeek = videoElement?.readyState || 0;
              if (videoElement) {
                videoElement.currentTime = target;
              }

              player.currentTime = target;

              const readyStateAfterSeek = videoElement?.readyState || 0;
              if (readyStateBeforeSeek >= 2 || readyStateAfterSeek >= 2) {
                transitions.finishRecordRestore();
              }
            } catch (error) {
              console.warn('即时恢复播放进度失败，将等待播放器事件:', error);
            }
          }
        }
      } else if (isValidTargetEpisode && !isSameEpisodeRecord) {
        // 无有效续播时间时无需继续保持恢复标记
        transitions.endRecordRestoreFlag();
      }

      playRecordAppliedRef.current = true;
    } catch (error) {
      console.error('读取播放记录失败:', error);
    }
  }, [
    currentSource,
    currentId,
    playRecords,
    totalEpisodes,
    currentEpisodeIndexRef,
    isEpisodeChangingRef,
    setCurrentEpisodeIndex,
    playRecordKeyRef,
    playRecordAppliedRef,
    artPlayerRef,
    transitions,
  ]);
};
