'use client';

import { useEffect } from 'react';

import LoadingScreen from '@/components/play/LoadingScreen';

import { preloadPlayerModules } from '@/app/play/utils/artplayerLoader';

export default function PlayLoading() {
  useEffect(() => {
    preloadPlayerModules();
  }, []);

  return (
    <LoadingScreen loadingStage='entering' loadingMessage='正在进入影院' />
  );
}
