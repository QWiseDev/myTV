import type { MutableRefObject } from 'react';

import type { PlayArtplayer } from './playerTypes';

/** NotAllowedError（自动播放被拦截）时的重试退避 */
const AUTOPLAY_NOT_ALLOWED_RETRY_DELAY_MS = 200;
/** AbortError（上一次播放请求被打断）时的重试退避 */
const AUTOPLAY_ABORT_RETRY_DELAY_MS = 500;
/** 自动播放整体延后启动，避开 iOS 首帧限制 */
const AUTOPLAY_START_DELAY_MS = 200;
/** 首次播放成功后解除静音的延迟 */
const FIRST_PLAY_UNMUTE_DELAY_MS = 500;
/** 用户交互兜底播放成功后恢复音量的延迟 */
const INTERACTION_UNMUTE_DELAY_MS = 1000;
const DEFAULT_VOLUME = 0.7;

interface PlayerAutoPlayDeps {
  isActivePlayer: () => boolean;
  lastVolumeRef: MutableRefObject<number>;
}

function hasUserActivation(): boolean {
  if (typeof navigator === 'undefined') return false;
  const activation = (
    navigator as Navigator & {
      userActivation?: { hasBeenActive?: boolean };
    }
  ).userActivation;
  if (!activation || typeof activation.hasBeenActive !== 'boolean') {
    return true;
  }
  return activation.hasBeenActive;
}

/**
 * 静音起播成功后恢复声音：
 * - 若页面已有用户交互（userActivation.hasBeenActive），延时直接取消静音；
 * - 若尚无用户交互，Chrome 强行取消静音会报错并自动暂停视频，改为保持静音播放并在首次交互时恢复声音。
 */
function scheduleUnmuteAfterMutedAutoPlay(
  artPlayer: PlayArtplayer,
  deps: PlayerAutoPlayDeps,
): void {
  const { isActivePlayer, lastVolumeRef } = deps;
  const restoreVolume = () => {
    if (!isActivePlayer() || !artPlayer.muted) return;
    artPlayer.muted = false;
    artPlayer.volume = lastVolumeRef.current || DEFAULT_VOLUME;
  };

  if (hasUserActivation()) {
    setTimeout(restoreVolume, FIRST_PLAY_UNMUTE_DELAY_MS);
    return;
  }

  if (artPlayer.notice) {
    artPlayer.notice.show = '已静音自动播放，点击页面恢复声音';
  }

  let handled = false;
  const detach = () => {
    document.removeEventListener('pointerdown', handleGesture, true);
    document.removeEventListener('keydown', handleGesture, true);
    artPlayer.off?.('destroy', detach);
  };
  const handleGesture = () => {
    if (handled) return;
    handled = true;
    detach();
    restoreVolume();
  };

  document.addEventListener('pointerdown', handleGesture, true);
  document.addEventListener('keydown', handleGesture, true);
  artPlayer.on?.('destroy', detach);
}

/**
 * iOS/Safari 静音起播后恢复音量：自动播放策略要求静音起播，
 * 首次 video:play 后在允许取消静音的时机恢复上次音量。
 */
export function restoreMutedVolumeOnFirstPlay(
  artPlayer: PlayArtplayer,
  deps: PlayerAutoPlayDeps,
): void {
  if (!artPlayer.muted) return;

  const { isActivePlayer } = deps;

  const handleFirstPlay = () => {
    if (!isActivePlayer()) return;
    scheduleUnmuteAfterMutedAutoPlay(artPlayer, deps);
    artPlayer.off('video:play', handleFirstPlay);
  };

  artPlayer.on('video:play', handleFirstPlay);
}

/**
 * 自动播放兜底：iOS/Safari 下 play() 被拦截时按退避间隔重试（最多 3 次），
 * 仍失败则提示用户，并监听首次用户交互（video:play / 全局 click）后再播放。
 */
export function scheduleAutoPlayWithFallback(
  artPlayer: PlayArtplayer,
  deps: PlayerAutoPlayDeps,
): void {
  const { isActivePlayer, lastVolumeRef } = deps;

  const tryAutoPlay = async () => {
    if (!isActivePlayer()) return;
    try {
      let playAttempts = 0;
      const maxAttempts = 3;

      const attemptPlay = async (): Promise<boolean> => {
        if (!isActivePlayer()) return false;
        playAttempts++;

        try {
          await artPlayer.play();
          return true;
        } catch (playError: unknown) {
          const playErrorName =
            playError instanceof Error ? playError.name : '';

          if (playErrorName === 'NotAllowedError') {
            if (playAttempts < maxAttempts) {
              // 自动播放策略只认 muted，调低音量无效；
              // 静音起播（浏览器始终放行），待允许取消静音时再恢复声音。
              artPlayer.muted = true;
              artPlayer.volume = lastVolumeRef.current || DEFAULT_VOLUME;
              await new Promise((resolve) =>
                setTimeout(resolve, AUTOPLAY_NOT_ALLOWED_RETRY_DELAY_MS),
              );
              const mutedPlayOk = await attemptPlay();
              if (mutedPlayOk) {
                scheduleUnmuteAfterMutedAutoPlay(artPlayer, deps);
              }
              return mutedPlayOk;
            }
            return false;
          } else if (playErrorName === 'AbortError') {
            if (playAttempts < maxAttempts) {
              await new Promise((resolve) =>
                setTimeout(resolve, AUTOPLAY_ABORT_RETRY_DELAY_MS),
              );
              return attemptPlay();
            }
            return false;
          }
          return false;
        }
      };

      const success = await attemptPlay();
      if (!isActivePlayer()) return;

      if (!success && isActivePlayer()) {
        artPlayer.notice.show = '轻触播放按钮开始观看';

        let hasHandledFirstInteraction = false;
        const detachInteractionListeners = () => {
          artPlayer.off?.('video:play', handleFirstUserInteraction);
          artPlayer.off?.('destroy', detachInteractionListeners);
          document.removeEventListener('click', handleDocumentClick);
        };
        const handleFirstUserInteraction = async () => {
          if (!isActivePlayer()) {
            detachInteractionListeners();
            return;
          }
          if (hasHandledFirstInteraction) return;
          hasHandledFirstInteraction = true;
          detachInteractionListeners();

          try {
            await artPlayer.play();
            setTimeout(() => {
              if (!isActivePlayer()) return;
              // 静音起播成功后，用户交互触发的播放要恢复声音
              if (artPlayer.muted) {
                artPlayer.muted = false;
              }
              artPlayer.volume = lastVolumeRef.current || DEFAULT_VOLUME;
            }, INTERACTION_UNMUTE_DELAY_MS);
          } catch (error) {
            console.warn('用户交互播放失败:', error);
          }
        };
        const handleDocumentClick = (event: MouseEvent) => {
          if (!isActivePlayer()) {
            detachInteractionListeners();
            return;
          }
          const playerRoot = artPlayer.template?.$player;
          // 仅响应播放器区域内的点击，避免点击返回/选集/收藏等外部控件时强行起播
          if (
            playerRoot &&
            event.target instanceof Node &&
            !playerRoot.contains(event.target)
          ) {
            return;
          }
          void handleFirstUserInteraction();
        };

        artPlayer.on?.('video:play', handleFirstUserInteraction);
        artPlayer.on?.('destroy', detachInteractionListeners);
        document.addEventListener('click', handleDocumentClick);
      }
    } catch (error) {
      console.warn('自动播放回退机制执行失败:', error);
    }
  };

  setTimeout(tryAutoPlay, AUTOPLAY_START_DELAY_MS);
}
