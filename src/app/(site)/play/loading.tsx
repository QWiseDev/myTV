'use client';

import { useEffect } from 'react';

import { prefetchPlayTarget } from '@/lib/play-prefetch.client';

import LoadingScreen from '@/components/play/LoadingScreen';

import { preloadPlayerModules } from '@/app/play/utils/artplayerLoader';

export default function PlayLoading() {
  useEffect(() => {
    preloadPlayerModules();
    if (typeof window !== 'undefined' && window.location.search) {
      prefetchPlayTarget(window.location.search);
    }
  }, []);

  return (
    <LoadingScreen loadingStage='entering' loadingMessage='正在进入影院' />
  );
}
