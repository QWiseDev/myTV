import { useState } from 'react';

import {
  buildDefaultUserMenuSettings,
  readUserMenuSettings,
  type UserMenuRuntimeConfig,
  type UserMenuSettingsSnapshot,
  writeUserMenuSettings,
} from '@/lib/user-menu-settings';

interface RuntimeConfigWindow extends Window {
  RUNTIME_CONFIG?: UserMenuRuntimeConfig;
}

function getRuntimeConfig(): UserMenuRuntimeConfig {
  if (typeof window === 'undefined') {
    return {};
  }

  return (window as RuntimeConfigWindow).RUNTIME_CONFIG || {};
}

function persistUserMenuSetting(
  key: string,
  value: string,
  eventName?: string,
) {
  if (typeof window === 'undefined') {
    return;
  }

  localStorage.setItem(key, value);
  if (eventName) {
    window.dispatchEvent(new Event(eventName));
  }
}

function readInitialUserMenuSettings(): UserMenuSettingsSnapshot {
  if (typeof window === 'undefined') {
    return buildDefaultUserMenuSettings();
  }

  return readUserMenuSettings(localStorage, getRuntimeConfig());
}

export function useUserMenuSettingsController() {
  const [settings, setSettings] = useState<UserMenuSettingsSnapshot>(
    readInitialUserMenuSettings,
  );

  const updateSetting = <K extends keyof UserMenuSettingsSnapshot>(
    key: K,
    value: UserMenuSettingsSnapshot[K],
  ) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const handleAggregateToggle = (value: boolean) => {
    updateSetting('defaultAggregateSearch', value);
    persistUserMenuSetting('defaultAggregateSearch', JSON.stringify(value));
  };

  const handleDoubanProxyUrlChange = (value: string) => {
    updateSetting('doubanProxyUrl', value);
    persistUserMenuSetting('doubanProxyUrl', value);
  };

  const handleOptimizationToggle = (value: boolean) => {
    updateSetting('enableOptimization', value);
    persistUserMenuSetting('enableOptimization', JSON.stringify(value));
  };

  const handleFluidSearchToggle = (value: boolean) => {
    updateSetting('fluidSearch', value);
    persistUserMenuSetting('fluidSearch', JSON.stringify(value));
  };

  const handleContinueWatchingMinProgressChange = (value: number) => {
    updateSetting('continueWatchingMinProgress', value);
    persistUserMenuSetting('continueWatchingMinProgress', value.toString());
  };

  const handleContinueWatchingMaxProgressChange = (value: number) => {
    updateSetting('continueWatchingMaxProgress', value);
    persistUserMenuSetting('continueWatchingMaxProgress', value.toString());
  };

  const handleEnableContinueWatchingFilterToggle = (value: boolean) => {
    updateSetting('enableContinueWatchingFilter', value);
    persistUserMenuSetting(
      'enableContinueWatchingFilter',
      JSON.stringify(value),
    );
  };

  const handleEnableAutoSkipToggle = (value: boolean) => {
    updateSetting('enableAutoSkip', value);
    persistUserMenuSetting(
      'enableAutoSkip',
      JSON.stringify(value),
      'localStorageChanged',
    );
  };

  const handleEnableAutoNextEpisodeToggle = (value: boolean) => {
    updateSetting('enableAutoNextEpisode', value);
    persistUserMenuSetting(
      'enableAutoNextEpisode',
      JSON.stringify(value),
      'localStorageChanged',
    );
  };

  const handleDoubanDataSourceChange = (value: string) => {
    updateSetting('doubanDataSource', value);
    persistUserMenuSetting('doubanDataSource', value);
  };

  const handleDoubanImageProxyTypeChange = (value: string) => {
    updateSetting('doubanImageProxyType', value);
    persistUserMenuSetting(
      'doubanImageProxyType',
      value,
      'doubanImageProxyChanged',
    );
  };

  const handleDoubanImageProxyUrlChange = (value: string) => {
    updateSetting('doubanImageProxyUrl', value);
    persistUserMenuSetting(
      'doubanImageProxyUrl',
      value,
      'doubanImageProxyChanged',
    );
  };

  const handleResetSettings = () => {
    const nextSettings = buildDefaultUserMenuSettings(getRuntimeConfig());

    setSettings(nextSettings);

    if (typeof window !== 'undefined') {
      writeUserMenuSettings(localStorage, nextSettings);
      window.dispatchEvent(new Event('doubanImageProxyChanged'));
    }
  };

  return {
    handleAggregateToggle,
    handleContinueWatchingMaxProgressChange,
    handleContinueWatchingMinProgressChange,
    handleDoubanDataSourceChange,
    handleDoubanImageProxyTypeChange,
    handleDoubanImageProxyUrlChange,
    handleDoubanProxyUrlChange,
    handleEnableAutoNextEpisodeToggle,
    handleEnableAutoSkipToggle,
    handleEnableContinueWatchingFilterToggle,
    handleFluidSearchToggle,
    handleOptimizationToggle,
    handleResetSettings,
    settings,
  };
}
