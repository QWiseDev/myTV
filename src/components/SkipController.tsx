/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  deleteSkipConfig,
  EpisodeSkipConfig,
  getSkipConfig,
  saveSkipConfig,
  SkipSegment,
} from '@/lib/db.client';
import { safeJsonParse } from '@/lib/safe-storage';

import { SkipSegmentsPanel } from './skip/SkipSegmentsPanel';
import { SkipSettingsDialog } from './skip/SkipSettingsDialog';
import { secondsToTime, timeToSeconds } from './skip/skipTimeFormat';
import type { SkipBatchSettings } from './skip/types';
import { useDraggablePanel } from './skip/useDraggablePanel';

interface SkipControllerProps {
  source: string;
  id: string;
  title: string;
  episodeIndex?: number; // 新增：当前集数索引，用于区分不同集数
  artPlayerRef: React.MutableRefObject<any>;
  /** 播放器实例版本号：换源重建 Artplayer 时递增，确保监听绑到新实例 */
  playerInstanceId?: number;
  duration?: number;
  isSettingMode?: boolean;
  onSettingModeChange?: (isOpen: boolean) => void;
  onNextEpisode?: () => void; // 新增：跳转下一集的回调
}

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

/** 未保存单剧跳过配置时，仅对正片时长达标的剧集启用默认临时片头/片尾跳过，避免吞噬微短剧或短视频 */
export const MIN_DEFAULT_SKIP_DURATION_SECONDS = 360;

// 从 localStorage 读取全局自动跳过设置（脏数据安全回退默认值）
function readAutoSkipFlags() {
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

export default function SkipController({
  source,
  id,
  title,
  episodeIndex = 0,
  artPlayerRef,
  playerInstanceId = 0,
  duration = 0,
  isSettingMode = false,
  onSettingModeChange,
  onNextEpisode,
}: SkipControllerProps) {
  const skipConfigIdentity = `${source}\u0000${id}`;
  const [skipConfigState, setSkipConfigState] = useState<{
    identity: string;
    config: EpisodeSkipConfig | null;
    loaded: boolean;
  }>(() => ({
    identity: skipConfigIdentity,
    config: null,
    loaded: false,
  }));
  const skipConfigLoaded =
    skipConfigState.identity === skipConfigIdentity && skipConfigState.loaded;
  const skipConfig =
    skipConfigState.identity === skipConfigIdentity
      ? skipConfigState.config
      : null;
  const currentSkipConfigIdentityRef = useRef(skipConfigIdentity);
  useEffect(() => {
    currentSkipConfigIdentityRef.current = skipConfigIdentity;
  }, [skipConfigIdentity]);
  const setSkipConfig = useCallback(
    (config: EpisodeSkipConfig | null) => {
      if (currentSkipConfigIdentityRef.current !== skipConfigIdentity) return;
      setSkipConfigState({
        identity: skipConfigIdentity,
        config,
        loaded: true,
      });
    },
    [skipConfigIdentity],
  );
  const skipConfigRequestGenerationRef = useRef(0);
  const [showSkipButton, setShowSkipButton] = useState(false);
  const [currentSkipSegment, setCurrentSkipSegment] =
    useState<SkipSegment | null>(null);
  const [newSegment, setNewSegment] = useState<Partial<SkipSegment>>({});
  const [isAdvancedSettingsOpen, setIsAdvancedSettingsOpen] = useState(false); // 新增：控制高级设置折叠

  // 新增状态：批量设置模式 - 支持分:秒格式
  // 🔑 初始化时直接从 localStorage 读取用户设置，避免重新挂载时重置为默认值
  const [batchSettings, setBatchSettings] = useState<SkipBatchSettings>(() => {
    const { autoSkip, autoNextEpisode } = readAutoSkipFlags();

    return {
      openingStart: '0:00', // 片头开始时间（分:秒格式）
      openingEnd: '1:30', // 片头结束时间（分:秒格式，90秒=1分30秒）
      endingMode: 'remaining', // 片尾模式：'remaining'(剩余时间) 或 'absolute'(绝对时间)
      endingStart: '2:00', // 片尾开始时间（剩余时间模式：还剩多少时间开始倒计时；绝对时间模式：从视频开始多长时间）
      endingEnd: '', // 片尾结束时间（可选，空表示直接跳转下一集）
      autoSkip, // 🔑 从 localStorage 读取
      autoNextEpisode, // 🔑 从 localStorage 读取
    };
  });

  // 🔑 从 localStorage 读取用户全局设置，并监听变化
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // 读取 localStorage 的函数
    const loadUserSettings = () => {
      const { autoSkip, autoNextEpisode } = readAutoSkipFlags();

      setBatchSettings((prev) => ({
        ...prev,
        autoSkip,
        autoNextEpisode,
      }));
    };

    // 初始化时读取一次
    loadUserSettings();

    // 🔑 监听 storage 事件（其他标签页或窗口的变化）
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'enableAutoSkip' || e.key === 'enableAutoNextEpisode') {
        loadUserSettings();
      }
    };

    // 🔑 监听自定义事件（同一页面内UserMenu的变化）
    const handleLocalSettingsChange = () => {
      loadUserSettings();
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('localStorageChanged', handleLocalSettingsChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener(
        'localStorageChanged',
        handleLocalSettingsChange,
      );
    };
  }, []);

  const skipTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // 🔥 关键修复：记录已处理的片段，防止重复触发
  const lastProcessedSegmentRef = useRef<{
    type: string;
    episodeId: string;
  } | null>(null);

  // 🔥 新增：防止集数切换后立即触发的冷却时间
  const episodeSwitchCooldownRef = useRef<number>(0);

  // 管理面板拖动定位（位置持久化到 localStorage）
  const { position, isDragging, panelRef, handleMouseDown, handleTouchStart } =
    useDraggablePanel('skipControllerPosition', () => ({
      x: 16,
      y: window.innerHeight - 200,
    }));

  // 快速标记当前时间为片头结束
  const markCurrentAsOpeningEnd = useCallback(() => {
    if (!artPlayerRef.current) return;
    const currentTime = artPlayerRef.current.currentTime || 0;
    if (currentTime > 0) {
      setBatchSettings((prev) => ({
        ...prev,
        openingEnd: secondsToTime(currentTime),
      }));
      // 显示提示
      if (artPlayerRef.current.notice) {
        artPlayerRef.current.notice.show = `已标记片头结束: ${secondsToTime(
          currentTime,
        )}`;
      }
    }
  }, [artPlayerRef]);

  // 快速标记当前时间为片尾开始
  const markCurrentAsEndingStart = useCallback(() => {
    if (!artPlayerRef.current || !duration) return;
    const currentTime = artPlayerRef.current.currentTime || 0;

    if (batchSettings.endingMode === 'remaining') {
      // 剩余时间模式
      const remainingTime = duration - currentTime;
      if (remainingTime > 0) {
        setBatchSettings((prev) => ({
          ...prev,
          endingStart: secondsToTime(remainingTime),
        }));
        // 显示提示
        if (artPlayerRef.current.notice) {
          artPlayerRef.current.notice.show = `已标记片尾开始: 剩余${secondsToTime(
            remainingTime,
          )}`;
        }
      }
    } else {
      // 绝对时间模式
      if (currentTime > 0) {
        setBatchSettings((prev) => ({
          ...prev,
          endingStart: secondsToTime(currentTime),
        }));
        // 显示提示
        if (artPlayerRef.current.notice) {
          artPlayerRef.current.notice.show = `已标记片尾开始: ${secondsToTime(
            currentTime,
          )}`;
        }
      }
    }
  }, [artPlayerRef, duration, batchSettings.endingMode]);

  // 自动跳过逻辑
  const handleAutoSkip = useCallback(
    (segment: SkipSegment) => {
      if (!artPlayerRef.current) return;

      // 如果是片尾且开启了自动下一集，直接跳转下一集
      if (
        segment.type === 'ending' &&
        segment.autoNextEpisode &&
        onNextEpisode
      ) {
        // 🔑 先暂停视频，防止 video:ended 事件再次触发
        if (artPlayerRef.current) {
          if (!artPlayerRef.current.paused) {
            artPlayerRef.current.pause();
          }
          // 显示跳过提示
          if (artPlayerRef.current.notice) {
            artPlayerRef.current.notice.show = '自动跳转下一集';
          }
        }
        // 🔥 设置冷却时间，防止新集数立即触发
        episodeSwitchCooldownRef.current = Date.now();

        // 🔥 关键修复：立即调用 onNextEpisode，不使用延迟
        onNextEpisode();
      } else {
        // 否则跳到片段结束位置（最后一集若片尾已直达视频结尾，不再向 duration+1 越界 seek，避免触发 HLS 尾段错误）
        if (
          segment.type === 'ending' &&
          !onNextEpisode &&
          duration > 0 &&
          segment.end >= duration - 1
        ) {
          setCurrentSkipSegment(null);
          return;
        }
        const targetTime =
          duration > 0
            ? Math.min(segment.end + 1, Math.max(0, duration - 0.5))
            : segment.end + 1;
        artPlayerRef.current.currentTime = targetTime;
        // 显示跳过提示
        if (artPlayerRef.current.notice) {
          const segmentName = segment.type === 'opening' ? '片头' : '片尾';
          artPlayerRef.current.notice.show = `自动跳过${segmentName}`;
        }
      }

      setCurrentSkipSegment(null);
    },
    [artPlayerRef, duration, onNextEpisode],
  );

  // 计算当前生效的跳过片段配置
  const effectiveSegments = useMemo(() => {
    if (!skipConfigLoaded) return [];

    const segments = skipConfig?.segments;

    if (!segments || segments.length === 0) {
      // 未配置单剧自定义跳过规则且视频总时长不足正片阈值（如微短剧/预告片/时长未就绪）时，
      // 不套用全局默认 90s 片头 / 120s 片尾规则，避免起播即把整集误判为片尾跳过。
      if (duration < MIN_DEFAULT_SKIP_DURATION_SECONDS) {
        return [];
      }

      const tempSegments: SkipSegment[] = [];

      // 添加片头配置
      const openingStart = timeToSeconds(batchSettings.openingStart);
      const openingEnd = timeToSeconds(batchSettings.openingEnd);
      if (openingStart < openingEnd && openingEnd < duration) {
        tempSegments.push({
          type: 'opening',
          start: openingStart,
          end: openingEnd,
          autoSkip: batchSettings.autoSkip,
        });
      }

      // 添加片尾配置
      if (batchSettings.endingStart) {
        const endingStartSeconds = timeToSeconds(batchSettings.endingStart);
        const endingStart =
          batchSettings.endingMode === 'remaining'
            ? duration - endingStartSeconds
            : endingStartSeconds;

        if (endingStart > Math.max(0, openingEnd) && endingStart < duration) {
          tempSegments.push({
            type: 'ending',
            start: endingStart,
            end: duration,
            autoSkip: batchSettings.autoSkip,
            autoNextEpisode: batchSettings.autoNextEpisode,
            mode: batchSettings.endingMode as 'absolute' | 'remaining',
            remainingTime:
              batchSettings.endingMode === 'remaining'
                ? endingStartSeconds
                : undefined,
          });
        }
      }
      return tempSegments;
    }

    // 处理现有配置的 remaining 模式
    return segments.map((seg) => {
      if (
        seg.type === 'ending' &&
        seg.mode === 'remaining' &&
        seg.remainingTime
      ) {
        return {
          ...seg,
          start: duration - seg.remainingTime,
          end: duration,
        };
      }
      return seg;
    });
  }, [skipConfigLoaded, skipConfig, batchSettings, duration]);

  // 检查当前播放时间是否在跳过区间内
  const checkSkipSegment = useCallback(
    (time: number) => {
      // 🔥 检查冷却时间：如果刚切换集数不到3秒，不处理任何跳过逻辑
      const cooldownTime = 3000; // 3秒冷却时间
      const timeSinceSwitch = Date.now() - episodeSwitchCooldownRef.current;
      if (
        episodeSwitchCooldownRef.current > 0 &&
        timeSinceSwitch < cooldownTime
      ) {
        return;
      }

      // 也就是直接使用 memo 后的结果
      const currentSegment = effectiveSegments.find(
        (segment) =>
          time >= segment.start &&
          time <= segment.end &&
          !(
            segment.type === 'ending' &&
            !onNextEpisode &&
            duration > 0 &&
            segment.end >= duration - 1
          ),
      );

      // 🔥 关键修复：使用 source + id + episodeIndex 作为集数标识，确保不同集数有不同的ID
      const currentEpisodeId = `${source}_${id}_${episodeIndex}`;
      const lastProcessed = lastProcessedSegmentRef.current;

      // 比较片段类型而不是对象引用（避免临时对象导致的重复触发）
      if (currentSegment && currentSegment.type !== currentSkipSegment?.type) {
        // 🔥 关键修复：检查是否已经处理过这个片段（同一集同一片段类型）
        if (
          lastProcessed &&
          lastProcessed.type === currentSegment.type &&
          lastProcessed.episodeId === currentEpisodeId
        ) {
          return;
        }

        setCurrentSkipSegment(currentSegment);

        // 检查当前片段是否开启自动跳过（默认为true）
        const shouldAutoSkip = currentSegment.autoSkip !== false;

        if (shouldAutoSkip) {
          // 🔥 标记已处理
          lastProcessedSegmentRef.current = {
            type: currentSegment.type,
            episodeId: currentEpisodeId,
          };

          // 🔥 关键修复：立即执行跳过，不延迟！
          handleAutoSkip(currentSegment);
          setShowSkipButton(false); // 自动跳过时不显示按钮
        } else {
          // 手动模式同样标记当前集该片段已提示过，避免 8 秒自动隐藏后下一次 timeupdate 反复闪现
          lastProcessedSegmentRef.current = {
            type: currentSegment.type,
            episodeId: currentEpisodeId,
          };
          // 手动模式：显示跳过按钮
          setShowSkipButton(true);

          // 自动隐藏跳过按钮
          if (skipTimeoutRef.current) {
            clearTimeout(skipTimeoutRef.current);
          }
          skipTimeoutRef.current = setTimeout(() => {
            setShowSkipButton(false);
            setCurrentSkipSegment(null);
          }, 8000);
        }
      } else if (!currentSegment && currentSkipSegment?.type) {
        setCurrentSkipSegment(null);
        setShowSkipButton(false);
        if (skipTimeoutRef.current) {
          clearTimeout(skipTimeoutRef.current);
        }
      }
    },
    [
      id,
      episodeIndex,
      source,
      duration,
      onNextEpisode,
      effectiveSegments,
      currentSkipSegment?.type,
      handleAutoSkip,
    ], // 🔥 含 episodeIndex/source 用于防重复检查，currentSkipSegment 用于片段类型比较
  );

  // 执行跳过
  const handleSkip = useCallback(() => {
    if (!currentSkipSegment || !artPlayerRef.current) return;

    // 如果是片尾且有下一集回调，则播放下一集
    if (currentSkipSegment.type === 'ending' && onNextEpisode) {
      setShowSkipButton(false);
      setCurrentSkipSegment(null);

      if (skipTimeoutRef.current) {
        clearTimeout(skipTimeoutRef.current);
      }

      // 🔑 先暂停视频并显示提示，防止 video:ended 事件再次触发
      if (artPlayerRef.current) {
        if (!artPlayerRef.current.paused) {
          artPlayerRef.current.pause();
        }
        // 显示提示
        if (artPlayerRef.current.notice) {
          artPlayerRef.current.notice.show = '正在播放下一集...';
        }
      }

      // 🔥 关键修复：立即调用 onNextEpisode，不使用延迟
      // onNextEpisode 内部会设置 isSkipControllerTriggeredRef 标志，必须在 video:ended 事件之前设置
      onNextEpisode();
      return;
    }

    // 片头或没有下一集回调时，执行普通跳过（避免向 duration+1 越界 seek）
    const targetTime =
      duration > 0
        ? Math.min(currentSkipSegment.end + 1, Math.max(0, duration - 0.5))
        : currentSkipSegment.end + 1; // 跳到片段结束后1秒
    artPlayerRef.current.currentTime = targetTime;
    setShowSkipButton(false);
    setCurrentSkipSegment(null);

    if (skipTimeoutRef.current) {
      clearTimeout(skipTimeoutRef.current);
    }

    // 显示跳过提示
    if (artPlayerRef.current.notice) {
      const segmentName =
        currentSkipSegment.type === 'opening' ? '片头' : '片尾';
      artPlayerRef.current.notice.show = `已跳过${segmentName}`;
    }
  }, [currentSkipSegment, artPlayerRef, duration, onNextEpisode]);

  const notifyPlayer = useCallback(
    (message: string) => {
      if (artPlayerRef.current?.notice) {
        artPlayerRef.current.notice.show = message;
      }
    },
    [artPlayerRef],
  );

  // 保存新的跳过片段（单个片段模式）
  const handleSaveSegment = useCallback(async () => {
    if (
      newSegment.start === undefined ||
      newSegment.end === undefined ||
      !newSegment.type
    ) {
      notifyPlayer('请填写完整的跳过片段信息');
      return;
    }

    if (newSegment.start >= newSegment.end) {
      notifyPlayer('开始时间必须小于结束时间');
      return;
    }

    try {
      const segment: SkipSegment = {
        start: newSegment.start,
        end: newSegment.end,
        type: newSegment.type as 'opening' | 'ending',
        title:
          newSegment.title || (newSegment.type === 'opening' ? '片头' : '片尾'),
        autoSkip: true, // 默认开启自动跳过
        autoNextEpisode: newSegment.type === 'ending', // 片尾默认开启自动下一集
      };

      const updatedConfig: EpisodeSkipConfig = {
        source,
        id,
        title,
        segments: skipConfig?.segments
          ? [...skipConfig.segments, segment]
          : [segment],
        updated_time: Date.now(),
      };

      await saveSkipConfig(source, id, updatedConfig);
      setSkipConfig(updatedConfig);
      onSettingModeChange?.(false);
      setNewSegment({});

      notifyPlayer('跳过片段已保存');
    } catch (err) {
      console.error('保存跳过片段失败:', err);
      notifyPlayer('保存失败，请重试');
    }
  }, [
    id,
    newSegment,
    notifyPlayer,
    onSettingModeChange,
    setSkipConfig,
    skipConfig,
    source,
    title,
  ]);

  // 保存批量设置的跳过配置
  const handleSaveBatchSettings = useCallback(async () => {
    const segments: SkipSegment[] = [];

    // 添加片头设置
    if (batchSettings.openingStart && batchSettings.openingEnd) {
      const start = timeToSeconds(batchSettings.openingStart);
      const end = timeToSeconds(batchSettings.openingEnd);

      if (start >= end) {
        notifyPlayer('片头开始时间必须小于结束时间');
        return;
      }

      segments.push({
        start,
        end,
        type: 'opening',
        title: '片头',
        autoSkip: batchSettings.autoSkip,
      });
    }

    // 添加片尾设置
    if (batchSettings.endingStart) {
      const endingStartSeconds = timeToSeconds(batchSettings.endingStart);

      if (batchSettings.endingMode === 'remaining') {
        // 剩余时间模式：保存剩余时间信息
        let actualStartSeconds = duration - endingStartSeconds;

        if (actualStartSeconds < 0) {
          actualStartSeconds = 0;
        }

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
          remainingTime: endingStartSeconds, // 保存剩余时间
        });
      } else {
        // 绝对时间模式
        const actualStartSeconds = endingStartSeconds;
        const actualEndSeconds = batchSettings.endingEnd
          ? timeToSeconds(batchSettings.endingEnd)
          : duration;

        if (actualStartSeconds >= actualEndSeconds) {
          notifyPlayer('片尾开始时间必须小于结束时间');
          return;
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
      notifyPlayer('请至少设置片头或片尾时间');
      return;
    }

    try {
      const updatedConfig: EpisodeSkipConfig = {
        source,
        id,
        title,
        segments,
        updated_time: Date.now(),
      };

      await saveSkipConfig(source, id, updatedConfig);
      setSkipConfig(updatedConfig);
      // batchSettings 会通过 useEffect 自动从 skipConfig 同步，不需要手动重置
      onSettingModeChange?.(false);

      notifyPlayer('跳过配置已保存');
    } catch (err) {
      console.error('保存跳过配置失败:', err);
      notifyPlayer('保存失败，请重试');
    }
  }, [
    batchSettings,
    duration,
    notifyPlayer,
    source,
    id,
    title,
    onSettingModeChange,
    setSkipConfig,
  ]);

  // 删除跳过片段
  const handleDeleteSegment = useCallback(
    async (index: number) => {
      if (!skipConfig?.segments) return;

      try {
        const updatedSegments = skipConfig.segments.filter(
          (_, i) => i !== index,
        );

        if (updatedSegments.length === 0) {
          // 如果没有片段了，删除整个配置
          await deleteSkipConfig(source, id);
          setSkipConfig(null);
        } else {
          // 更新配置
          const updatedConfig: EpisodeSkipConfig = {
            ...skipConfig,
            segments: updatedSegments,
            updated_time: Date.now(),
          };
          await saveSkipConfig(source, id, updatedConfig);
          setSkipConfig(updatedConfig);
        }

        notifyPlayer('跳过片段已删除');
      } catch (err) {
        console.error('删除跳过片段失败:', err);
        notifyPlayer('删除失败，请重试');
      }
    },
    [id, notifyPlayer, setSkipConfig, skipConfig, source],
  );

  // 计算实际的 segments（处理 remaining 模式）
  const actualSegments = useMemo(() => {
    if (!skipConfig?.segments) return [];

    return skipConfig.segments.map((seg) => {
      if (
        seg.type === 'ending' &&
        seg.mode === 'remaining' &&
        seg.remainingTime &&
        duration > 0
      ) {
        // 基于当前 duration 重新计算片尾时间
        return {
          ...seg,
          start: duration - seg.remainingTime,
          end: duration,
        };
      }
      return seg;
    });
  }, [skipConfig, duration]);

  const buildBatchSettingsFromConfig = useCallback(
    (prev: SkipBatchSettings): SkipBatchSettings => {
      const openingSegment = skipConfig?.segments.find(
        (segment) => segment.type === 'opening',
      );
      const endingValues = getEndingBatchTimeValues(
        skipConfig?.segments.find((segment) => segment.type === 'ending'),
        duration,
      );

      return {
        ...prev,
        openingStart: openingSegment
          ? secondsToTime(openingSegment.start)
          : '0:00',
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
    },
    [duration, skipConfig],
  );

  const restoreBatchSettings = useCallback(() => {
    setBatchSettings((prev) => buildBatchSettingsFromConfig(prev));
  }, [buildBatchSettingsFromConfig]);

  // source/id 变化时立即失效旧配置并恢复默认表单与全局跳过开关
  const [prevSkipConfigIdentity, setPrevSkipConfigIdentity] =
    useState(skipConfigIdentity);
  if (prevSkipConfigIdentity !== skipConfigIdentity) {
    setPrevSkipConfigIdentity(skipConfigIdentity);
    setSkipConfigState({
      identity: skipConfigIdentity,
      config: null,
      loaded: false,
    });
    const { autoSkip, autoNextEpisode } = readAutoSkipFlags();
    setBatchSettings((prev) => ({
      ...prev,
      openingStart: '0:00',
      openingEnd: '1:30',
      endingMode: 'remaining',
      endingStart: '2:00',
      endingEnd: '',
      autoSkip,
      autoNextEpisode,
    }));
  }

  // 配置加载/变更或重新打开设置面板时同步表单，丢弃上次未保存的编辑
  const [prevBatchSyncState, setPrevBatchSyncState] = useState({
    skipConfigLoaded,
    skipConfig,
    duration,
    isSettingMode,
  });
  if (
    prevBatchSyncState.skipConfigLoaded !== skipConfigLoaded ||
    prevBatchSyncState.skipConfig !== skipConfig ||
    prevBatchSyncState.duration !== duration ||
    prevBatchSyncState.isSettingMode !== isSettingMode
  ) {
    const reopenedSettings = !prevBatchSyncState.isSettingMode && isSettingMode;
    const configOrDurationChanged =
      prevBatchSyncState.skipConfigLoaded !== skipConfigLoaded ||
      prevBatchSyncState.skipConfig !== skipConfig ||
      prevBatchSyncState.duration !== duration;
    setPrevBatchSyncState({
      skipConfigLoaded,
      skipConfig,
      duration,
      isSettingMode,
    });
    if (skipConfigLoaded && (configOrDurationChanged || reopenedSettings)) {
      setBatchSettings((prev) => buildBatchSettingsFromConfig(prev));
    }
  }

  // 当 source 或 id 或 episodeIndex 变化时，清理跳过按钮展示状态（换集时）
  const episodeKey = `${source}\u0000${id}\u0000${episodeIndex}`;
  const [prevEpisodeKey, setPrevEpisodeKey] = useState(episodeKey);
  if (prevEpisodeKey !== episodeKey) {
    setPrevEpisodeKey(episodeKey);
    setShowSkipButton(false);
    setCurrentSkipSegment(null);
  }

  // source/id 是配置身份；换源后异步加载新配置，并阻止旧请求写回。
  useEffect(() => {
    const requestGeneration = ++skipConfigRequestGenerationRef.current;
    let active = true;

    void getSkipConfig(source, id)
      .then((config) => {
        if (
          !active ||
          skipConfigRequestGenerationRef.current !== requestGeneration
        ) {
          return;
        }
        setSkipConfigState({
          identity: skipConfigIdentity,
          config,
          loaded: true,
        });
      })
      .catch((err) => {
        if (
          active &&
          skipConfigRequestGenerationRef.current === requestGeneration
        ) {
          console.error('❌ 加载跳过配置失败:', err);
        }
      });

    return () => {
      active = false;
    };
  }, [id, skipConfigIdentity, source]);

  const checkCurrentPlayerTime = useCallback(() => {
    const player = artPlayerRef.current;
    const time =
      player?.currentTime ||
      player?.video?.currentTime ||
      player?.$video?.currentTime ||
      0;

    if (time > 0) {
      checkSkipSegment(time);
    }
  }, [artPlayerRef, checkSkipSegment]);

  const checkCurrentPlayerTimeRef = useRef(checkCurrentPlayerTime);
  useEffect(() => {
    checkCurrentPlayerTimeRef.current = checkCurrentPlayerTime;
  }, [checkCurrentPlayerTime]);

  // 监听播放器时间变化，避免父组件每秒传 currentTime 触发 React 重渲染；
  // 依赖 playerInstanceId 确保换源重建 Artplayer 后重绑到新实例
  useEffect(() => {
    let stopped = false;
    let waitTimer: NodeJS.Timeout | null = null;
    let detachTimeUpdate: (() => void) | null = null;
    let attempts = 0;
    const MAX_ATTEMPTS = 60; // 最多等待约 30s（60 × 500ms），避免无界轮询

    const waitForPlayer = () => {
      if (stopped) return;

      const player = artPlayerRef.current;
      // 播放器实例由动态导入异步创建，尚未就绪时有界重试等待
      if (!player?.on) {
        if (attempts++ < MAX_ATTEMPTS) {
          waitTimer = setTimeout(waitForPlayer, 500);
        }
        return;
      }

      const handleTimeUpdate = () => {
        checkCurrentPlayerTimeRef.current();
      };
      player.on('video:timeupdate', handleTimeUpdate);
      detachTimeUpdate = () => {
        player.off?.('video:timeupdate', handleTimeUpdate);
      };

      // 用播放器 ready 事件触发首次检查，而非轮询/盲调
      if (player.isReady) {
        checkCurrentPlayerTimeRef.current();
      } else {
        player.once?.('ready', () => {
          if (!stopped) checkCurrentPlayerTimeRef.current();
        });
      }
    };

    waitForPlayer();

    return () => {
      stopped = true;
      if (waitTimer) {
        clearTimeout(waitTimer);
      }
      detachTimeUpdate?.();
    };
  }, [artPlayerRef, playerInstanceId, source, id, episodeIndex]);

  // 当 source 或 id 或 episodeIndex 变化时，重置已处理标记并设置切集冷却时间
  useEffect(() => {
    // 🔥 清除已处理标记，允许新集数重新处理
    lastProcessedSegmentRef.current = null;
    // 🔥 设置冷却时间，防止新集数立即触发自动跳过
    episodeSwitchCooldownRef.current = Date.now();

    if (skipTimeoutRef.current) {
      clearTimeout(skipTimeoutRef.current);
    }
  }, [source, id, episodeIndex]);

  // 组件卸载时清理定时器
  useEffect(() => {
    const skipTimeout = skipTimeoutRef;
    return () => {
      if (skipTimeout.current) {
        clearTimeout(skipTimeout.current);
      }
    };
  }, []);

  // 🔑 关闭弹窗的统一处理函数
  const handleCloseDialog = useCallback(() => {
    onSettingModeChange?.(false);
    restoreBatchSettings();
  }, [onSettingModeChange, restoreBatchSettings]);

  return (
    <div className='skip-controller'>
      {/* 跳过按钮 - 爱奇艺式小胶囊，播放器内左上角 */}
      {showSkipButton && currentSkipSegment && (
        <button
          onClick={handleSkip}
          className='absolute top-4 left-4 z-[9999] flex items-center gap-1 rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium text-white/90 backdrop-blur-sm transition-colors hover:bg-black/80 hover:text-white animate-fade-in'
        >
          {currentSkipSegment.type === 'opening'
            ? '跳过片头'
            : onNextEpisode
              ? '下一集'
              : '跳过片尾'}
          <span aria-hidden='true'>▸</span>
        </button>
      )}

      {/* 设置模式面板 - 增强版批量设置 */}
      {isSettingMode && (
        <SkipSettingsDialog
          batchSettings={batchSettings}
          setBatchSettings={setBatchSettings}
          newSegment={newSegment}
          setNewSegment={setNewSegment}
          isAdvancedSettingsOpen={isAdvancedSettingsOpen}
          onToggleAdvancedSettings={() =>
            setIsAdvancedSettingsOpen(!isAdvancedSettingsOpen)
          }
          onClose={handleCloseDialog}
          onMarkOpeningEnd={markCurrentAsOpeningEnd}
          onMarkEndingStart={markCurrentAsEndingStart}
          onSaveBatchSettings={handleSaveBatchSettings}
          onSaveSegment={handleSaveSegment}
        />
      )}

      {/* 管理已有片段 - 优化为可拖动 */}
      {actualSegments.length > 0 && !isSettingMode && (
        <SkipSegmentsPanel
          segments={actualSegments}
          onDeleteSegment={handleDeleteSegment}
          onOpenSettings={() => onSettingModeChange?.(true)}
          panelRef={panelRef}
          position={position}
          isDragging={isDragging}
          onMouseDown={handleMouseDown}
          onTouchStart={handleTouchStart}
        />
      )}

      <style jsx>{`
        @keyframes fade-in {
          from {
            opacity: 0;
            transform: translateY(-10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .animate-fade-in {
          animation: fade-in 0.3s ease-out;
        }
      `}</style>
    </div>
  );
}
