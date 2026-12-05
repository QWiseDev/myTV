'use client';

import { useEffect } from 'react';

import { prefetchPlayTarget } from '@/lib/play-prefetch.client';

import LoadingScreen from '@/components/play/LoadingScreen';

import { preloadPlayerModules } from '@/app/play/utils/artplayerLoader';

export default function PlayLoading() {
  useEffect(() => {
    preloadPlayerModules();
    // 与 RSC 导航并行预热播放主界面分包，切换就绪时无二次等待
    void import('@/components/play/PlayerAndEpisodeSection').catch(
      () => undefined,
    );
    if (typeof window !== 'undefined' && window.location.search) {
      prefetchPlayTarget(window.location.search);
    }
  }, []);

  return (
    <LoadingScreen loadingStage='entering' loadingMessage='正在进入影院' />
  );
}
