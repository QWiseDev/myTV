'use client';

import { Suspense, useState } from 'react';

import { ChannelInfoPanel } from './_components/ChannelInfoPanel';
import { ChannelSidebar } from './_components/ChannelSidebar';
import { LivePlayerArea } from './_components/LivePlayerArea';
import { LiveErrorView, LiveLoadingView } from './_components/LiveStatusViews';
import {
  useCenterActiveGroup,
  useChannelListDom,
  useChannelSearch,
} from './hooks/useChannelListControls';
import { useLiveAutoRefresh } from './hooks/useLiveAutoRefresh';
import { useLiveFavorite } from './hooks/useLiveFavorite';
import { useLivePlayer } from './hooks/useLivePlayer';
import { useLivePlayProgress } from './hooks/useLivePlayProgress';
import type { LiveChannel, LiveSource } from './hooks/useLiveSources';
import { useLiveSources } from './hooks/useLiveSources';

function LivePageClient() {
  const [error, setError] = useState<string | null>(null);
  const [isSwitchingSource, setIsSwitchingSource] = useState(false);
  const [activeTab, setActiveTab] = useState<'channels' | 'sources'>(
    'channels',
  );
  const [isChannelListCollapsed, setIsChannelListCollapsed] = useState(false);

  const {
    selectedGroup,
    setSelectedGroup,
    groupContainerRef,
    groupButtonRefs,
    channelListRef,
    scrollToChannel,
    simulateGroupClick,
  } = useChannelListDom();

  // 数据层：直播源 / 频道 / 分组 / EPG
  const {
    loading,
    loadingStage,
    loadingMessage,
    liveSources,
    currentSource,
    setCurrentSource,
    currentSourceRef,
    currentChannels,
    currentChannel,
    setCurrentChannel,
    currentChannelRef,
    groupedChannels,
    filteredChannels,
    setFilteredChannels,
    videoUrl,
    setVideoUrl,
    isVideoLoading,
    setIsVideoLoading,
    epgData,
    setEpgData,
    isEpgLoading,
    setIsEpgLoading,
    isRefreshingSource,
    refreshLiveSources,
    fetchChannels,
    fetchChannelEpg,
  } = useLiveSources({ scrollToChannel, simulateGroupClick, setActiveTab });

  // 播放器生命周期与快捷键
  const {
    artRef,
    artPlayerRef,
    unsupportedType,
    setUnsupportedType,
    cleanupPlayer,
    retryIfFailed,
    resetErrorCounters,
  } = useLivePlayer({
    videoUrl,
    channels: currentChannels,
    currentChannel,
    currentSourceRef,
    loading,
    setError,
    setIsVideoLoading,
  });

  // 直播播放时长追踪（满 3 分钟写入播放记录，同步至播放统计、观看历史与继续观看）
  useLivePlayProgress({
    artPlayerRef,
    currentSource,
    currentChannel,
  });

  // 收藏、自动刷新、搜索与分组条居中
  const { favorited, handleToggleFavorite } = useLiveFavorite({
    currentSource,
    currentChannel,
    currentSourceRef,
    currentChannelRef,
  });
  const {
    autoRefreshEnabled,
    setAutoRefreshEnabled,
    autoRefreshInterval,
    setAutoRefreshInterval,
  } = useLiveAutoRefresh(refreshLiveSources);
  const { searchQuery, currentSourceSearchResults, handleSearchChange } =
    useChannelSearch(currentChannels);
  useCenterActiveGroup(
    selectedGroup,
    groupedChannels,
    groupContainerRef,
    groupButtonRefs,
  );

  // 切换直播源
  const handleSourceChange = async (source: LiveSource) => {
    try {
      setIsSwitchingSource(true);
      cleanupPlayer();
      setUnsupportedType(null);
      setEpgData(null);
      setCurrentSource(source);
      await fetchChannels(source);
    } catch (err) {
      console.error('切换直播源失败:', err);
    } finally {
      setIsSwitchingSource(false);
      setActiveTab('channels');
    }
  };

  // 切换频道
  const handleChannelChange = async (channel: LiveChannel) => {
    if (isSwitchingSource) return;

    if (channel.id === currentChannel?.id && channel.url === videoUrl) {
      retryIfFailed();
      return;
    }

    cleanupPlayer();
    setUnsupportedType(null);
    resetErrorCounters();

    setCurrentChannel(channel);
    setVideoUrl(channel.url);

    setTimeout(() => {
      scrollToChannel(channel);
    }, 100);

    if (channel.tvgId && currentSource) {
      await fetchChannelEpg(currentSource.key, channel.tvgId);
    } else {
      setEpgData(null);
      setIsEpgLoading(false);
    }
  };

  // 切换分组
  const handleGroupChange = (group: string) => {
    if (isSwitchingSource) return;

    setSelectedGroup(group);
    const filtered = currentChannels.filter(
      (channel) => channel.group === group,
    );
    setFilteredChannels(filtered);

    if (
      currentChannel &&
      filtered.some((channel) => channel.id === currentChannel.id)
    ) {
      setTimeout(() => {
        scrollToChannel(currentChannel);
      }, 100);
    } else if (channelListRef.current) {
      channelListRef.current.scrollTo({
        top: 0,
        behavior: 'smooth',
      });
    }
  };

  if (loading) {
    return (
      <LiveLoadingView
        loadingStage={loadingStage}
        loadingMessage={loadingMessage}
      />
    );
  }

  if (error) {
    return (
      <LiveErrorView error={error} onRetry={() => window.location.reload()} />
    );
  }

  return (
    <div className='flex flex-col gap-2 px-5 pb-4 lg:px-[3rem] 2xl:px-20 md:h-full'>
      {/* 播放器区：顶着菜单栏，高度铺满视口剩余部分（参考爱奇艺剧场模式） */}
      <div
        className={`grid gap-2 md:h-full transition-all duration-300 ease-in-out ${
          isChannelListCollapsed ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-4'
        }`}
      >
        <LivePlayerArea
          artRef={artRef}
          currentSource={currentSource}
          currentChannel={currentChannel}
          isChannelListCollapsed={isChannelListCollapsed}
          onToggleCollapse={() =>
            setIsChannelListCollapsed(!isChannelListCollapsed)
          }
          unsupportedType={unsupportedType}
          isVideoLoading={isVideoLoading}
        />

        <ChannelSidebar
          isChannelListCollapsed={isChannelListCollapsed}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          currentSource={currentSource}
          currentChannel={currentChannel}
          isSwitchingSource={isSwitchingSource}
          groupedChannels={groupedChannels}
          selectedGroup={selectedGroup}
          onGroupChange={handleGroupChange}
          groupContainerRef={groupContainerRef}
          groupButtonRefs={groupButtonRefs}
          filteredChannels={filteredChannels}
          channelListRef={channelListRef}
          onChannelChange={handleChannelChange}
          currentSourceSearchResults={currentSourceSearchResults}
          liveSources={liveSources}
          isRefreshingSource={isRefreshingSource}
          onRefresh={refreshLiveSources}
          autoRefreshEnabled={autoRefreshEnabled}
          onAutoRefreshEnabledChange={setAutoRefreshEnabled}
          autoRefreshInterval={autoRefreshInterval}
          onAutoRefreshIntervalChange={setAutoRefreshInterval}
          onSourceChange={handleSourceChange}
        />
      </div>

      {/* 当前频道信息 */}
      {currentChannel && (
        <ChannelInfoPanel
          currentChannel={currentChannel}
          currentSource={currentSource}
          favorited={favorited}
          onToggleFavorite={handleToggleFavorite}
          programs={epgData?.programs || []}
          isEpgLoading={isEpgLoading}
        />
      )}
    </div>
  );
}

export default function LivePage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <LivePageClient />
    </Suspense>
  );
}
