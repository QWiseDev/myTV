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

    const transitions = {
      clearPendingTimers: jest.fn(),
      finishSourceSwitch: jest.fn(),
    };

    const { unmount } = renderHook(() =>
      usePlayerLifecycle({
        artPlayerRef,
        danmuPluginStateRef: { current: null },
        videoErrorHandlerRef: { current: null },
        transitions,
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
    expect(transitions.clearPendingTimers).toHaveBeenCalled();
    expect(transitions.finishSourceSwitch).toHaveBeenCalledTimes(1);
  });

  test('skips Wake Lock request when page is hidden', async () => {
    const requestMock = jest.fn();
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestMock },
    });
    const originalVisibility = Object.getOwnPropertyDescriptor(
      document,
      'visibilityState',
    );
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });

    try {
      const { result } = renderHook(() =>
        usePlayerLifecycle({
          artPlayerRef: { current: null },
          danmuPluginStateRef: { current: null },
          videoErrorHandlerRef: { current: null },
          transitions: {
            clearPendingTimers: jest.fn(),
            finishSourceSwitch: jest.fn(),
          },
          switchPromiseRef: { current: null },
          isVideoLoading: false,
          setIsVideoLoading: jest.fn(),
          resetDanmuLoadState: jest.fn(),
        }),
      );

      await result.current.requestWakeLock();
      expect(requestMock).not.toHaveBeenCalled();
    } finally {
      if (originalVisibility) {
        Object.defineProperty(document, 'visibilityState', originalVisibility);
      }
    }
  });
});
