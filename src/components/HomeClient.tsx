'use client';

import { useSearchParams } from 'next/navigation';
import { Activity, lazy, Suspense, useMemo } from 'react';

import type { HeroBannerItem } from '@/lib/admin.types';
import type { HomeData, HomeInitialPlaybackData } from '@/lib/home-data-types';
import { useAnnouncementVisibility } from '@/hooks/useAnnouncementVisibility';
import { useFavoriteItems } from '@/hooks/useFavoriteItems';
import { useHomeData } from '@/hooks/useHomeData';
import { usePrefetchPlayRoute } from '@/hooks/usePrefetchPlayRoute';

import AnnouncementModal from '@/components/AnnouncementModal';
import HomeTabContent, {
  type HomeContinueWatchingState,
} from '@/components/HomeTabContent';
import { useSite } from '@/components/SiteProvider';

import {
  PlaybackDataProvider,
  usePlaybackData,
} from '@/contexts/PlayPageContext';

const FavoritesSection = lazy(() => import('@/components/FavoritesSection'));
const SlotMachineFloatButton = lazy(
  () => import('@/components/SlotMachineFloatButton'),
);

type HomeTab = 'home' | 'favorites';

function HomeContent({
  initialHomeData,
  initialCustomBanners,
}: {
  initialHomeData?: HomeData;
  initialCustomBanners?: HeroBannerItem[];
}) {
  usePrefetchPlayRoute();
  // Tab 状态由 URL ?tab= 派生（顶栏收藏夹入口跳转 /?tab=favorites）
  const searchParams = useSearchParams();
  const activeTab: HomeTab =
    searchParams.get('tab') === 'favorites' ? 'favorites' : 'home';

  const {
    playRecords,
    watchingUpdates,
    hasMorePlayRecords,
    loadingMorePlayRecords,
    loadingPlayRecords,
    loadMorePlayRecords,
    deleteRecord,
    clearAll,
    playRecordsLoadError,
    refreshWatchingUpdates,
    retryPlayRecords,
  } = usePlaybackData();

  const {
    favoriteItems,
    favoriteLoadError,
    loadingFavorites,
    retryFavorites,
    clearFavorites,
  } = useFavoriteItems(activeTab);
  const {
    errors: homeErrors,
    homeData,
    loading: homeLoading,
    retrySection,
  } = useHomeData({
    activeTab,
    refreshWatchingUpdates,
    initialData: initialHomeData,
  });

  const { announcement } = useSite();
  const { showAnnouncement, closeAnnouncement } =
    useAnnouncementVisibility(announcement);

  const continueWatching = useMemo<HomeContinueWatchingState>(
    () => ({
      playRecords: playRecords ?? {},
      watchingUpdates: watchingUpdates ?? null,
      loading: loadingPlayRecords,
      loadingMore: loadingMorePlayRecords,
      hasMore: hasMorePlayRecords,
      loadError: playRecordsLoadError,
      onDeleteRecord: deleteRecord,
      onClearAll: clearAll,
      onLoadMore: loadMorePlayRecords,
      onRetry: retryPlayRecords,
    }),
    [
      playRecords,
      watchingUpdates,
      loadingPlayRecords,
      loadingMorePlayRecords,
      hasMorePlayRecords,
      playRecordsLoadError,
      deleteRecord,
      clearAll,
      loadMorePlayRecords,
      retryPlayRecords,
    ],
  );

  return (
    <>
      <div className='overflow-visible'>
        {activeTab === 'favorites' && (
          <Suspense fallback={null}>
            <FavoritesSection
              favoriteItems={favoriteItems}
              loadError={favoriteLoadError}
              loading={loadingFavorites}
              onClearAll={clearFavorites}
              onRetry={retryFavorites}
            />
          </Suspense>
        )}

        {/* 使用 React 19.2 <Activity> 在首页与收藏夹往返时保活 DOM/滚动位置，同时在隐藏态自动卸载 Effect */}
        <Activity mode={activeTab === 'home' ? 'visible' : 'hidden'}>
          <HomeTabContent
            continueWatching={continueWatching}
            customBanners={initialCustomBanners}
            errors={homeErrors}
            homeData={homeData}
            loading={homeLoading}
            retrySection={retrySection}
          />
        </Activity>
      </div>

      <AnnouncementModal
        announcement={announcement || ''}
        isOpen={showAnnouncement}
        onClose={closeAnnouncement}
      />

      <Suspense fallback={null}>
        <SlotMachineFloatButton />
      </Suspense>
    </>
  );
}

export default function HomeClient({
  initialHomeData,
  initialPlaybackData,
  initialCustomBanners,
}: {
  initialHomeData?: HomeData;
  initialPlaybackData?: HomeInitialPlaybackData;
  initialCustomBanners?: HeroBannerItem[];
}) {
  return (
    <PlaybackDataProvider initialPlaybackData={initialPlaybackData}>
      <HomeContent
        initialHomeData={initialHomeData}
        initialCustomBanners={initialCustomBanners}
      />
    </PlaybackDataProvider>
  );
}
