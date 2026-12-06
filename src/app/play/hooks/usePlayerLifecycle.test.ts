import { renderHook } from '@testing-library/react';

import { usePlayerLifecycle } from './usePlayerLifecycle';
import type { PlayArtplayer } from '../utils/playerTypes';

jest.mock('../utils/artplayerLoader', () => ({
  preloadPlayerModules: jest.fn(),
}));

describe('usePlayerLifecycle', () => {
  test('invokes onBeforeUnmountRef before destroying artPlayerRef on unmount', () => {
    const order: string[] = [];
    const destroy = jest.fn(() => {
      order.push('destroy');
    });
    const artPlayerRef: { current: PlayArtplayer | null } = {
      current: {
        video: document.createElement('video'),
        destroy,
      } as unknown as PlayArtplayer,
    };
    const onBeforeUnmountRef = {
      current: () => {
        order.push(
          artPlayerRef.current ? 'save-with-player' : 'save-missing-player',
        );
      },
    };

    const { unmount } = renderHook(() =>
      usePlayerLifecycle({
        artPlayerRef,
        danmuOperationTimeoutRef: { current: null },
        episodeSwitchTimeoutRef: { current: null },
        danmuPluginStateRef: { current: null },
        videoErrorHandlerRef: { current: null },
        isSourceChangingRef: { current: false },
        sourceChangeOwnerRef: { current: null },
        switchPromiseRef: { current: null },
        isVideoLoading: false,
        setIsVideoLoading: jest.fn(),
        resetDanmuLoadState: jest.fn(),
        onBeforeUnmountRef,
      }),
    );

    unmount();

    expect(order).toEqual(['save-with-player', 'destroy']);
    expect(artPlayerRef.current).toBeNull();
  });
});
