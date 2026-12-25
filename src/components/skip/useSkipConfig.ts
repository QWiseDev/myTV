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

import {
  buildBatchSkipSegments,
  createDefaultBatchSettings,
  mapSkipConfigToBatchSettings,
  readAutoSkipFlags,
  resolveActualSegments,
} from './skipConfigUtils';
import { secondsToTime } from './skipTimeFormat';
import type { SkipBatchSettings } from './types';

interface UseSkipConfigOptions {
  source: string;
  id: string;
  title: string;
  duration: number;
  artPlayerRef: React.MutableRefObject<any>;
  isSettingMode: boolean;
  onSettingModeChange?: (isOpen: boolean) => void;
}

export function useSkipConfig({
  source,
  id,
  title,
  duration,
  artPlayerRef,
  isSettingMode,
  onSettingModeChange,
}: UseSkipConfigOptions) {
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

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const currentSkipConfigIdentityRef = useRef(skipConfigIdentity);
  useEffect(() => {
    currentSkipConfigIdentityRef.current = skipConfigIdentity;
  }, [skipConfigIdentity]);

  const skipConfigRequestGenerationRef = useRef(0);

  const commitSkipConfig = useCallback(
    (identity: string, config: EpisodeSkipConfig | null) => {
      if (
        !isMountedRef.current ||
        currentSkipConfigIdentityRef.current !== identity
      ) {
        return;
      }
      setSkipConfigState({
        identity,
        config,
        loaded: true,
      });
    },
    [],
  );

  const [newSegment, setNewSegment] = useState<Partial<SkipSegment>>({});
  const [isAdvancedSettingsOpen, setIsAdvancedSettingsOpen] = useState(false);

  // 初始化时直接从 localStorage 读取用户设置，避免重新挂载时重置为默认值
  const [batchSettings, setBatchSettings] = useState<SkipBatchSettings>(() =>
    createDefaultBatchSettings(),
  );

  // 监听全局自动跳过开关变化
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const loadUserSettings = () => {
      const { autoSkip, autoNextEpisode } = readAutoSkipFlags();
      setBatchSettings((prev) => ({
        ...prev,
        autoSkip,
        autoNextEpisode,
      }));
    };

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'enableAutoSkip' || e.key === 'enableAutoNextEpisode') {
        loadUserSettings();
      }
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('localStorageChanged', loadUserSettings);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('localStorageChanged', loadUserSettings);
    };
  }, []);

  const notifyPlayer = useCallback(
    (message: string) => {
      if (artPlayerRef.current?.notice) {
        artPlayerRef.current.notice.show = message;
      }
    },
    [artPlayerRef],
  );

  const markCurrentAsOpeningEnd = useCallback(() => {
    if (!artPlayerRef.current) return;
    const currentTime = artPlayerRef.current.currentTime || 0;
    if (currentTime > 0) {
      setBatchSettings((prev) => ({
        ...prev,
        openingEnd: secondsToTime(currentTime),
      }));
      notifyPlayer(`已标记片头结束: ${secondsToTime(currentTime)}`);
    }
  }, [artPlayerRef, notifyPlayer]);

  const markCurrentAsEndingStart = useCallback(() => {
    if (!artPlayerRef.current || !duration) return;
    const currentTime = artPlayerRef.current.currentTime || 0;

    if (batchSettings.endingMode === 'remaining') {
      const remainingTime = duration - currentTime;
      if (remainingTime > 0) {
        setBatchSettings((prev) => ({
          ...prev,
          endingStart: secondsToTime(remainingTime),
        }));
        notifyPlayer(`已标记片尾开始: 剩余${secondsToTime(remainingTime)}`);
      }
    } else if (currentTime > 0) {
      setBatchSettings((prev) => ({
        ...prev,
        endingStart: secondsToTime(currentTime),
      }));
      notifyPlayer(`已标记片尾开始: ${secondsToTime(currentTime)}`);
    }
  }, [artPlayerRef, duration, batchSettings.endingMode, notifyPlayer]);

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

    const capturedIdentity = skipConfigIdentity;
    try {
      const segment: SkipSegment = {
        start: newSegment.start,
        end: newSegment.end,
        type: newSegment.type as 'opening' | 'ending',
        title:
          newSegment.title || (newSegment.type === 'opening' ? '片头' : '片尾'),
        autoSkip: true,
        autoNextEpisode: newSegment.type === 'ending',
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
      if (
        !isMountedRef.current ||
        currentSkipConfigIdentityRef.current !== capturedIdentity
      ) {
        return;
      }
      // 使早于本次保存发起的在飞 getSkipConfig 请求失效，避免覆盖新配置
      skipConfigRequestGenerationRef.current += 1;
      commitSkipConfig(capturedIdentity, updatedConfig);
      onSettingModeChange?.(false);
      setNewSegment({});

      notifyPlayer('跳过片段已保存');
    } catch (err) {
      if (
        !isMountedRef.current ||
        currentSkipConfigIdentityRef.current !== capturedIdentity
      ) {
        return;
      }
      console.error('保存跳过片段失败:', err);
      notifyPlayer('保存失败，请重试');
    }
  }, [
    commitSkipConfig,
    id,
    newSegment,
    notifyPlayer,
    onSettingModeChange,
    skipConfig,
    skipConfigIdentity,
    source,
    title,
  ]);

  const handleSaveBatchSettings = useCallback(async () => {
    const built = buildBatchSkipSegments(batchSettings, duration);
    if (!built.ok) {
      notifyPlayer(built.error);
      return;
    }

    const capturedIdentity = skipConfigIdentity;
    try {
      const updatedConfig: EpisodeSkipConfig = {
        source,
        id,
        title,
        segments: built.segments,
        updated_time: Date.now(),
      };

      await saveSkipConfig(source, id, updatedConfig);
      if (
        !isMountedRef.current ||
        currentSkipConfigIdentityRef.current !== capturedIdentity
      ) {
        return;
      }
      // 使早于本次保存发起的在飞 getSkipConfig 请求失效，避免覆盖新配置
      skipConfigRequestGenerationRef.current += 1;
      commitSkipConfig(capturedIdentity, updatedConfig);
      onSettingModeChange?.(false);

      notifyPlayer('跳过配置已保存');
    } catch (err) {
      if (
        !isMountedRef.current ||
        currentSkipConfigIdentityRef.current !== capturedIdentity
      ) {
        return;
      }
      console.error('保存跳过配置失败:', err);
      notifyPlayer('保存失败，请重试');
    }
  }, [
    batchSettings,
    commitSkipConfig,
    duration,
    id,
    notifyPlayer,
    onSettingModeChange,
    skipConfigIdentity,
    source,
    title,
  ]);

  const handleDeleteSegment = useCallback(
    async (index: number) => {
      if (!skipConfig?.segments) return;

      const capturedIdentity = skipConfigIdentity;
      try {
        const updatedSegments = skipConfig.segments.filter(
          (_, i) => i !== index,
        );

        if (updatedSegments.length === 0) {
          await deleteSkipConfig(source, id);
          if (
            !isMountedRef.current ||
            currentSkipConfigIdentityRef.current !== capturedIdentity
          ) {
            return;
          }
          skipConfigRequestGenerationRef.current += 1;
          commitSkipConfig(capturedIdentity, null);
        } else {
          const updatedConfig: EpisodeSkipConfig = {
            ...skipConfig,
            segments: updatedSegments,
            updated_time: Date.now(),
          };
          await saveSkipConfig(source, id, updatedConfig);
          if (
            !isMountedRef.current ||
            currentSkipConfigIdentityRef.current !== capturedIdentity
          ) {
            return;
          }
          skipConfigRequestGenerationRef.current += 1;
          commitSkipConfig(capturedIdentity, updatedConfig);
        }

        notifyPlayer('跳过片段已删除');
      } catch (err) {
        if (
          !isMountedRef.current ||
          currentSkipConfigIdentityRef.current !== capturedIdentity
        ) {
          return;
        }
        console.error('删除跳过片段失败:', err);
        notifyPlayer('删除失败，请重试');
      }
    },
    [
      commitSkipConfig,
      id,
      notifyPlayer,
      skipConfig,
      skipConfigIdentity,
      source,
    ],
  );

  const actualSegments = useMemo(
    () => resolveActualSegments(skipConfig, duration),
    [skipConfig, duration],
  );

  const buildBatchSettingsFromConfig = useCallback(
    (prev: SkipBatchSettings): SkipBatchSettings =>
      mapSkipConfigToBatchSettings(prev, skipConfig, duration),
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
    setBatchSettings(createDefaultBatchSettings());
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
    const configChanged =
      prevBatchSyncState.skipConfigLoaded !== skipConfigLoaded ||
      prevBatchSyncState.skipConfig !== skipConfig;
    const durationChangedWhileClosed =
      !isSettingMode && prevBatchSyncState.duration !== duration;
    setPrevBatchSyncState({
      skipConfigLoaded,
      skipConfig,
      duration,
      isSettingMode,
    });
    if (
      skipConfigLoaded &&
      (configChanged || durationChangedWhileClosed || reopenedSettings)
    ) {
      setBatchSettings((prev) => buildBatchSettingsFromConfig(prev));
    }
  }

  // source/id 是配置身份；换源后异步加载新配置，并阻止旧请求写回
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
          // 加载失败时仍标记 loaded=true（config: null），确保默认跳过片头片尾规则仍可生效
          setSkipConfigState({
            identity: skipConfigIdentity,
            config: null,
            loaded: true,
          });
        }
      });

    return () => {
      active = false;
    };
  }, [id, skipConfigIdentity, source]);

  const handleCloseDialog = useCallback(() => {
    onSettingModeChange?.(false);
    restoreBatchSettings();
  }, [onSettingModeChange, restoreBatchSettings]);

  return {
    skipConfigLoaded,
    skipConfig,
    batchSettings,
    setBatchSettings,
    newSegment,
    setNewSegment,
    isAdvancedSettingsOpen,
    setIsAdvancedSettingsOpen,
    actualSegments,
    markCurrentAsOpeningEnd,
    markCurrentAsEndingStart,
    handleSaveSegment,
    handleSaveBatchSettings,
    handleDeleteSegment,
    handleCloseDialog,
  };
}
