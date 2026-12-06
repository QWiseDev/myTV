/**
 * 播放器 UI 增强工具
 * 管理弹幕控件优化、进度条冲突修复、移动端适配等 UI 功能
 */

import type { MutableRefObject } from 'react';

import type { ArtPlayerLike } from './danmakuRuntime';
import {
  CAST_CORNER_CSS,
  CAST_CORNER_STYLE_ID,
  COMPACT_CONTROLS_MAX_WIDTH,
  CONTROL_SELECTOR_INTERACTION_CSS,
  CONTROL_SELECTOR_INTERACTION_STYLE_ID,
  DANMAKU_DRAG_FIX_CSS,
  DANMAKU_DRAG_FIX_STYLE_ID,
  DANMUKU_CONTROLS_OPTIMIZE_CSS,
  DANMUKU_CONTROLS_OPTIMIZE_STYLE_ID,
  MOBILE_CONTROLS_SLIM_CSS,
  MOBILE_CONTROLS_SLIM_STYLE_ID,
  mountManagedStyle,
} from './playerUiStyles';

type Cleanup = () => void;
const noop: Cleanup = () => undefined;

type ArtPlayerRefLike =
  | MutableRefObject<ArtPlayerLike | null>
  | ArtPlayerLike
  | null
  | undefined;

interface WebkitPresentationVideo extends HTMLVideoElement {
  webkitSupportsPresentationMode?: boolean;
  webkitPresentationMode?: string;
  webkitSetPresentationMode?: (mode: string) => void;
}

function getArtPlayer(refOrArt: ArtPlayerRefLike): ArtPlayerLike | null {
  if (!refOrArt) return null;
  return 'current' in refOrArt ? refOrArt.current : refOrArt;
}

function getPlayerRoot(refOrArt?: ArtPlayerRefLike): HTMLElement | null {
  const art = getArtPlayer(refOrArt);
  return (
    art?.template?.$player ||
    (document.querySelector('.art-video-player') as HTMLElement | null)
  );
}

/**
 * 确定性 DOM 挂载等待器：
 * 优先同步检测，若目标节点尚未渲染则监听 `art.on('ready')` 与 `MutationObserver`，
 * 节点一出现即刻绑定并自动断开观察；超过 maxWaitMs 自动停止，取代硬编码毫秒数盲等。
 */
function observePlayerDom(
  artPlayerRef: ArtPlayerRefLike,
  tryAttach: () => boolean,
  maxWaitMs = 6000,
): Cleanup {
  if (tryAttach()) return noop;

  let stopped = false;
  let observer: MutationObserver | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    observer?.disconnect();
    observer = null;
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    getArtPlayer(artPlayerRef)?.off?.('ready', handleReady);
  };

  const check = () => {
    if (stopped) return;
    if (tryAttach()) {
      stop();
    }
  };

  const handleReady = () => {
    check();
  };

  getArtPlayer(artPlayerRef)?.on?.('ready', handleReady);

  const observeTarget =
    getPlayerRoot(artPlayerRef) ||
    (typeof document !== 'undefined' ? document.body : null);
  if (typeof MutationObserver !== 'undefined' && observeTarget) {
    observer = new MutationObserver(check);
    observer.observe(observeTarget, { childList: true, subtree: true });
  }

  timeoutId = setTimeout(stop, maxWaitMs);
  return stop;
}

/**
 * 修复控制栏选择面板（画质/倍速）无法点选的问题。
 *
 * 根因：面板从 .art-bottom 内部向上溢出，而 .art-bottom 有 overflow:hidden，
 * 导致面板虽可见但命中测试被裁剪——鼠标移进面板等于离开控件，
 * hover 失效后面板立即关闭，选项点不到。
 */
export function fixControlSelectorInteraction(): Cleanup {
  return mountManagedStyle(
    CONTROL_SELECTOR_INTERACTION_STYLE_ID,
    CONTROL_SELECTOR_INTERACTION_CSS,
  );
}

function isCompactViewport(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.innerWidth <= COMPACT_CONTROLS_MAX_WIDTH
  );
}

/**
 * 移动端控制栏精简（按视口宽度与 .art-mobile 生效）。
 */
export function hideRedundantControlsOnMobile(): Cleanup {
  return mountManagedStyle(
    MOBILE_CONTROLS_SLIM_STYLE_ID,
    MOBILE_CONTROLS_SLIM_CSS,
  );
}

/**
 * 窄屏把投屏（Chromecast）与画中画（PiP）按钮挪到播放器右上角。
 */
export function relocateCornerControlsOnMobile(
  artPlayerRef?: ArtPlayerRefLike,
): Cleanup {
  const unmountCornerStyle = mountManagedStyle(
    CAST_CORNER_STYLE_ID,
    CAST_CORNER_CSS,
  );

  interface MovedButton {
    btn: HTMLElement;
    parent: HTMLElement;
    next: Node | null;
  }
  const movedButtons: MovedButton[] = [];
  let disposed = false;
  let resizeRaf = 0;

  const sync = () => {
    if (disposed) return;
    const player = getPlayerRoot(artPlayerRef);
    if (!player) return;
    const compact = isCompactViewport();

    for (const sel of ['.art-control-chromecast', '.art-control-pip']) {
      const btn = player.querySelector(sel) as HTMLElement | null;
      if (!btn) continue;
      const record = movedButtons.find((item) => item.btn === btn);

      if (compact && !record) {
        // 先记录原位再挪动，窗口变宽时按原位置归位
        const parent = btn.parentElement;
        if (!parent) continue;
        const next = btn.nextSibling;
        btn.classList.add('art-cast-corner');
        player.appendChild(btn);
        movedButtons.push({ btn, parent, next });
      } else if (!compact && record) {
        btn.classList.remove('art-cast-corner');
        if (record.parent.isConnected) {
          record.parent.insertBefore(btn, record.next);
        }
        movedButtons.splice(movedButtons.indexOf(record), 1);
      }
    }
  };

  const stopObserving = observePlayerDom(
    artPlayerRef,
    () => {
      sync();
      const player = getPlayerRoot(artPlayerRef);
      if (!player) return false;
      const foundBoth =
        Boolean(player.querySelector('.art-control-chromecast')) &&
        Boolean(player.querySelector('.art-control-pip'));
      return movedButtons.length >= 2 || foundBoth;
    },
    6000,
  );

  const onResize = () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(sync);
  };
  window.addEventListener('resize', onResize);

  return () => {
    disposed = true;
    stopObserving();
    window.removeEventListener('resize', onResize);
    cancelAnimationFrame(resizeRaf);
    movedButtons.splice(0).forEach(({ btn, parent, next }) => {
      btn.classList.remove('art-cast-corner');
      if (parent.isConnected) {
        parent.insertBefore(btn, next);
      }
    });
    unmountCornerStyle();
  };
}

/**
 * 优化弹幕控件的 CSS
 * 隐藏弹幕开关按钮和发射器，优化配置面板显示
 */
export function optimizeDanmukuControlsCSS(): Cleanup {
  return mountManagedStyle(
    DANMUKU_CONTROLS_OPTIMIZE_STYLE_ID,
    DANMUKU_CONTROLS_OPTIMIZE_CSS,
  );
}

/**
 * 修复弹幕菜单与进度条拖拽冲突
 * 基于 ArtPlayer 原生拖拽逻辑进行精确控制
 */
export function fixDanmakuProgressConflict(
  artPlayerRef?: ArtPlayerRefLike,
): Cleanup {
  let isDraggingProgress = false;
  let progressControl: HTMLElement | null = null;
  let playerRoot: HTMLElement | null = null;
  let unmountDragStyle: Cleanup | null = null;
  let resetInterval: NodeJS.Timeout | null = null;

  const resolveRoot = () => playerRoot || getPlayerRoot(artPlayerRef);

  const clearInlinePanelSuppression = () => {
    const root = resolveRoot() || document;
    const panels = root.querySelectorAll(
      '.artplayer-plugin-danmuku .apd-config-panel, .artplayer-plugin-danmuku .apd-style-panel',
    ) as NodeListOf<HTMLElement>;
    panels.forEach((panel) => {
      if (panel.style.opacity === '0') {
        panel.style.opacity = '';
        panel.style.pointerEvents = '';
        panel.style.visibility = '';
      }
    });
  };

  const handleProgressMouseDown = (event: MouseEvent) => {
    if (event.button === 0) {
      isDraggingProgress = true;
      resolveRoot()?.setAttribute('data-dragging', 'true');
    }
  };

  const handleDocumentMouseMove = (e: MouseEvent) => {
    const playerContainer = resolveRoot();
    if (!playerContainer || !playerContainer.contains(e.target as Node)) {
      return;
    }

    if (isDraggingProgress) {
      const panels = playerContainer.querySelectorAll(
        '.artplayer-plugin-danmuku .apd-config-panel, .artplayer-plugin-danmuku .apd-style-panel',
      ) as NodeListOf<HTMLElement>;
      panels.forEach((panel) => {
        if (panel.style.opacity !== '0') {
          panel.style.opacity = '0';
          panel.style.pointerEvents = 'none';
          panel.style.visibility = 'hidden';
        }
      });
    }
  };

  const handleDocumentMouseUp = () => {
    if (!isDraggingProgress) return;

    isDraggingProgress = false;
    resolveRoot()?.removeAttribute('data-dragging');
    clearInlinePanelSuppression();
  };

  const stopObserving = observePlayerDom(artPlayerRef, () => {
    playerRoot = getPlayerRoot(artPlayerRef);
    progressControl = (playerRoot?.querySelector('.art-control-progress') ||
      document.querySelector('.art-control-progress')) as HTMLElement | null;
    if (!progressControl) return false;

    progressControl.addEventListener('mousedown', handleProgressMouseDown);
    document.addEventListener('mousemove', handleDocumentMouseMove);
    document.addEventListener('mouseup', handleDocumentMouseUp);

    unmountDragStyle = mountManagedStyle(
      DANMAKU_DRAG_FIX_STYLE_ID,
      DANMAKU_DRAG_FIX_CSS,
    );

    resetInterval = setInterval(() => {
      try {
        if (!isDraggingProgress) {
          clearInlinePanelSuppression();
        }
      } catch (error) {
        console.warn('弹幕状态重置失败:', error);
      }
    }, 300000);
    return true;
  });

  return () => {
    stopObserving();
    if (resetInterval) clearInterval(resetInterval);

    progressControl?.removeEventListener('mousedown', handleProgressMouseDown);
    document.removeEventListener('mousemove', handleDocumentMouseMove);
    document.removeEventListener('mouseup', handleDocumentMouseUp);

    resolveRoot()?.removeAttribute('data-dragging');
    clearInlinePanelSuppression();
    unmountDragStyle?.();
    unmountDragStyle = null;
  };
}

/**
 * 移动端弹幕配置按钮点击切换支持
 * 基于 ArtPlayer 设置按钮原理
 */
export function addMobileDanmakuToggle(
  artPlayerRef: ArtPlayerRefLike,
): Cleanup {
  const isMobile =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent,
    );
  if (!isMobile) return noop;

  let configButton: Element | null = null;
  let configPanel: Element | null = null;
  let playerRoot: HTMLElement | null = null;
  let isConfigVisible = false;
  let resizeTimer: NodeJS.Timeout | null = null;

  const scheduleAdjust = (delayMs: number) => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(adjustPanelPosition, delayMs);
  };

  const adjustPanelPosition = () => {
    const player = playerRoot || getPlayerRoot(artPlayerRef);
    if (!player || !configButton || !configPanel) return;

    try {
      const panelElement = configPanel as HTMLElement;
      panelElement.style.left = '';
      panelElement.style.right = '';
      panelElement.style.transform = '';
    } catch (error) {
      console.warn('弹幕面板位置调整失败:', error);
    }
  };

  const handleConfigClick = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();

    isConfigVisible = !isConfigVisible;
    if (!configPanel) return;

    if (isConfigVisible) {
      (configPanel as HTMLElement).style.display = 'block';
      scheduleAdjust(10);
    } else {
      (configPanel as HTMLElement).style.display = 'none';
    }
  };

  const handleArtResize = () => {
    if (isConfigVisible) {
      scheduleAdjust(50);
    }
  };

  const handleOrientationChange = () => {
    if (isConfigVisible) {
      scheduleAdjust(100);
    }
  };

  const handleDocumentClick = (e: MouseEvent) => {
    const playerContainer = playerRoot || getPlayerRoot(artPlayerRef);
    if (!playerContainer || !playerContainer.contains(e.target as Node)) {
      return;
    }

    if (
      isConfigVisible &&
      configButton &&
      configPanel &&
      !configButton.contains(e.target as Node) &&
      !configPanel.contains(e.target as Node)
    ) {
      isConfigVisible = false;
      (configPanel as HTMLElement).style.display = 'none';
    }
  };

  const stopObserving = observePlayerDom(artPlayerRef, () => {
    playerRoot = getPlayerRoot(artPlayerRef);
    const scope = playerRoot || document;
    configButton = scope.querySelector('.artplayer-plugin-danmuku .apd-config');
    configPanel = scope.querySelector(
      '.artplayer-plugin-danmuku .apd-config-panel',
    );

    if (!configButton || !configPanel) {
      return false;
    }

    configButton.addEventListener('click', handleConfigClick);

    const art = getArtPlayer(artPlayerRef);
    if (art?.on) {
      art.on('resize', handleArtResize);
    }

    window.addEventListener('orientationchange', handleOrientationChange);
    window.addEventListener('resize', handleOrientationChange);
    document.addEventListener('click', handleDocumentClick);
    return true;
  });

  return () => {
    stopObserving();
    if (resizeTimer) clearTimeout(resizeTimer);

    configButton?.removeEventListener('click', handleConfigClick);
    getArtPlayer(artPlayerRef)?.off?.('resize', handleArtResize);
    window.removeEventListener('orientationchange', handleOrientationChange);
    window.removeEventListener('resize', handleOrientationChange);
    document.removeEventListener('click', handleDocumentClick);
  };
}

export function enablePictureInPictureControl(
  artPlayerRef: ArtPlayerRefLike,
): Cleanup {
  let pipControl: HTMLElement | null = null;

  const tryTogglePip = async () => {
    const art = getArtPlayer(artPlayerRef);
    const video = art?.video as HTMLVideoElement | undefined;
    if (!video) return;

    const webkitVideo = video as WebkitPresentationVideo;
    const canWebkitPip =
      !!webkitVideo?.webkitSupportsPresentationMode &&
      typeof webkitVideo.webkitSetPresentationMode === 'function';

    if (!canWebkitPip) return;

    try {
      const mode = webkitVideo.webkitPresentationMode;
      webkitVideo.webkitSetPresentationMode?.(
        mode === 'picture-in-picture' ? 'inline' : 'picture-in-picture',
      );
    } catch (_) {
      if (art?.notice) {
        art.notice.show = '画中画启动失败';
      }
    }
  };

  const handlePipClick = async (e: MouseEvent) => {
    const art = getArtPlayer(artPlayerRef);
    const video = art?.video as HTMLVideoElement | undefined;
    if (!video) return;

    const hasNativePip = typeof video.requestPictureInPicture === 'function';
    if (hasNativePip) return;

    const webkitVideo = video as WebkitPresentationVideo;
    const canWebkitPip =
      !!webkitVideo?.webkitSupportsPresentationMode &&
      typeof webkitVideo.webkitSetPresentationMode === 'function';
    if (!canWebkitPip) {
      if (art?.notice) {
        art.notice.show = '当前浏览器不支持画中画';
      }
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    await tryTogglePip();
  };

  const stopObserving = observePlayerDom(artPlayerRef, () => {
    const root = getPlayerRoot(artPlayerRef) || document;
    pipControl = root.querySelector('.art-control-pip') as HTMLElement | null;
    if (!pipControl) return false;
    if (pipControl.dataset.pipEnhanced === 'true') return true;
    pipControl.dataset.pipEnhanced = 'true';

    pipControl.addEventListener('click', handlePipClick, true);
    return true;
  });

  return () => {
    stopObserving();
    pipControl?.removeEventListener('click', handlePipClick, true);
    if (pipControl?.dataset.pipEnhanced === 'true') {
      delete pipControl.dataset.pipEnhanced;
    }
  };
}

/**
 * 一次性应用所有 UI 增强功能
 */
export function applyAllUiEnhancements(
  artPlayerRef: ArtPlayerRefLike,
): Cleanup {
  const art = getArtPlayer(artPlayerRef);
  art?.__uiEnhancementsCleanup?.();

  const cleanups = [
    fixControlSelectorInteraction(),
    hideRedundantControlsOnMobile(),
    relocateCornerControlsOnMobile(artPlayerRef),
    optimizeDanmukuControlsCSS(),
    fixDanmakuProgressConflict(artPlayerRef),
    addMobileDanmakuToggle(artPlayerRef),
    enablePictureInPictureControl(artPlayerRef),
  ];

  const cleanup = () => {
    cleanups.splice(0).forEach((dispose) => dispose());
    if (art?.__uiEnhancementsCleanup === cleanup) {
      delete art.__uiEnhancementsCleanup;
    }
  };

  if (art) {
    art.__uiEnhancementsCleanup = cleanup;
  }

  return cleanup;
}
