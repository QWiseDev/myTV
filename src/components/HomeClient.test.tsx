import { fireEvent, render, screen } from '@testing-library/react';
import React, { useEffect, useState } from 'react';

let currentTab: string | null = null;
const mockEffectMount = jest.fn();
const mockEffectCleanup = jest.fn();

jest.mock('next/navigation', () => ({
  useSearchParams: () => ({
    get: (key: string) => (key === 'tab' ? currentTab : null),
  }),
}));

jest.mock('@/hooks/usePrefetchPlayRoute', () => ({
  usePrefetchPlayRoute: jest.fn(),
}));

jest.mock('@/hooks/useAnnouncementVisibility', () => ({
  useAnnouncementVisibility: () => ({
    showAnnouncement: false,
    closeAnnouncement: jest.fn(),
  }),
}));

jest.mock('@/hooks/useFavoriteItems', () => ({
  useFavoriteItems: () => ({
    favoriteItems: [],
    favoriteLoadError: null,
    loadingFavorites: false,
    retryFavorites: jest.fn(),
    clearFavorites: jest.fn(),
  }),
}));

jest.mock('@/hooks/useHomeData', () => ({
  useHomeData: () => ({
    errors: {},
    homeData: {
      hotMovies: [],
      hotTvShows: [],
      hotVarietyShows: [],
      bangumiCalendarData: [],
    },
    loading: false,
    retrySection: jest.fn(),
  }),
}));

jest.mock('@/components/SiteProvider', () => ({
  useSite: () => ({ announcement: '' }),
}));

jest.mock('@/contexts/PlayPageContext', () => ({
  PlaybackDataProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  usePlaybackData: () => ({
    playRecords: {},
    watchingUpdates: null,
    hasMorePlayRecords: false,
    loadingMorePlayRecords: false,
    loadingPlayRecords: false,
    loadMorePlayRecords: jest.fn(),
    deleteRecord: jest.fn(),
    clearAll: jest.fn(),
    playRecordsLoadError: null,
    refreshWatchingUpdates: jest.fn(),
    retryPlayRecords: jest.fn(),
  }),
}));

jest.mock('@/components/AnnouncementModal', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@/components/FavoritesSection', () => ({
  __esModule: true,
  default: () => <div data-testid='favorites-section'>收藏夹</div>,
}));

jest.mock('@/components/SlotMachineFloatButton', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@/components/HomeTabContent', () => ({
  __esModule: true,
  default: function MockHomeTabContent() {
    const [count, setCount] = useState(0);

    useEffect(() => {
      mockEffectMount();
      return () => {
        mockEffectCleanup();
      };
    }, []);

    return (
      <div data-testid='home-tab-content'>
        <button
          type='button'
          data-testid='home-counter'
          onClick={() => setCount((c) => c + 1)}
        >
          {count}
        </button>
      </div>
    );
  },
}));

import HomeClient from './HomeClient';

describe('HomeClient (<Activity> 首页/收藏夹切换)', () => {
  beforeEach(() => {
    currentTab = null;
    mockEffectMount.mockClear();
    mockEffectCleanup.mockClear();
  });

  it('切到收藏夹时卸载首页 Effect，切回首页时保留内部状态并重新激活', async () => {
    const { rerender } = render(<HomeClient />);

    const counterBtn = screen.getByTestId('home-counter');
    expect(screen.getByTestId('home-tab-content')).toBeVisible();
    expect(screen.queryByTestId('favorites-section')).not.toBeInTheDocument();
    expect(mockEffectMount).toHaveBeenCalledTimes(1);

    fireEvent.click(counterBtn);
    expect(counterBtn).toHaveTextContent('1');

    currentTab = 'favorites';
    rerender(<HomeClient />);

    expect(await screen.findByTestId('favorites-section')).toBeVisible();
    expect(mockEffectCleanup).toHaveBeenCalledTimes(1);

    currentTab = null;
    rerender(<HomeClient />);

    expect(screen.getByTestId('home-tab-content')).toBeVisible();
    expect(screen.getByTestId('home-counter')).toHaveTextContent('1');
    expect(mockEffectMount).toHaveBeenCalledTimes(2);
  });
});
