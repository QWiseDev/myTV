/**
 * 播放器 UI 增强工具
 * 管理弹幕控件优化、进度条冲突修复、移动端适配等 UI 功能
 */

import type { MutableRefObject } from 'react';

import type { ArtPlayerLike } from './danmakuRuntime';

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
 * 修复控制栏选择面板（画质/倍速）无法点选的问题。
 *
 * 根因：面板从 .art-bottom 内部向上溢出，而 .art-bottom 有 overflow:hidden，
 * 导致面板虽可见但命中测试被裁剪——鼠标移进面板等于离开控件，
 * hover 失效后面板立即关闭，选项点不到。
 */
export function fixControlSelectorInteraction(): Cleanup {
  const styleId = 'art-selector-interaction-fix';
  if (document.getElementById(styleId)) return noop;

  const style = document.createElement('style');
  style.id = styleId;
  style.textContent = `
    /* 1) 面板从 .art-bottom 内部向上溢出，而它有 overflow:hidden，
       会让面板可见却无法命中——仅在底栏可见且未锁屏时解除裁剪，避免隐藏态 translateY 溢出播放器底边。 */
    .art-video-player.art-control-show:not(.art-lock) .art-bottom,
    .art-video-player.art-hover:not(.art-lock) .art-bottom {
      overflow: visible !important;
    }

    /* 底栏自动隐藏或锁屏时彻底禁用整行控制栏与选择器面板，防止透明底栏下误触切画质/倍速 */
    .art-video-player:not(.art-control-show):not(.art-hover) .art-controls,
    .art-video-player:not(.art-control-show):not(.art-hover) .art-controls *,
    .art-video-player.art-lock .art-controls,
    .art-video-player.art-lock .art-controls * {
      pointer-events: none !important;
    }

    .art-video-player:not(.art-control-show):not(.art-hover) .art-selector-list,
    .art-video-player.art-lock .art-selector-list {
      opacity: 0 !important;
      visibility: hidden !important;
      pointer-events: none !important;
    }

    /* 2) 层叠：进度条 .art-progress 自带 z-index:1000，
       且 .art-controls(z-index:10) 形成层叠上下文封顶了子元素。
       面板必须盖过进度条，否则鼠标上移到进度条区域时被抢走 hover，面板立即关闭。 */
    .art-video-player .art-controls,
    .art-video-player .art-control-selector,
    .art-video-player .art-selector-list {
      z-index: 1001 !important;
    }
  `;
  document.head.appendChild(style);

  return () => {
    style.remove();
  };
}

/**
 * 窄屏控制栏阈值：与 CSS 媒体查询保持一致。
 * 不依赖 UA——手机、平板竖屏、桌面窄窗口都按同一套精简布局处理，
 * 避免「窗口缩到手机宽度但 UA 仍是桌面」时底栏溢出、按钮被挤出画面。
 */
const COMPACT_CONTROLS_MAX_WIDTH = 767;

function isCompactViewport(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.innerWidth <= COMPACT_CONTROLS_MAX_WIDTH
  );
}

/**
 * 移动端控制栏精简。
 *
 * 小屏放不下全部控件：控制栏溢出时整行会被引擎推出可视区，最左边的
 * 播放按钮反而先消失。音量在移动端用设备键调节；画质在移动端意义不大
 * （小屏 + 自动码率），两者直接隐藏，把空间留给播放/时间/倍速/全屏。
 * 同时按视口宽度（而非 UA）生效，窄窗口调试/平板竖屏同样精简。
 * PiP / 网页全屏已在配置层关闭（artplayerConfig.ts）。
 */
export function hideRedundantControlsOnMobile(): Cleanup {
  const styleId = 'art-mobile-controls-slim';
  if (document.getElementById(styleId)) return noop;

  const style = document.createElement('style');
  style.id = styleId;
  style.textContent = `
    .art-video-player.art-mobile .art-control-volume,
    .art-video-player.art-mobile .art-control-quality {
      display: none !important;
    }

    @media (max-width: ${COMPACT_CONTROLS_MAX_WIDTH}px) {
      /* 与 Artplayer 的 .art-mobile 变量保持一致：控件从 46px 收窄到 38px，
         底栏 6 个控件在 320px 小屏也放得下 */
      .art-video-player {
        --art-bottom-gap: 10px;
        --art-control-height: 38px;
        --art-control-icon-scale: 1;
        --art-state-size: 60px;
        --art-settings-max-height: 180px;
        --art-selector-max-height: 180px;
        --art-control-opacity: 1;
      }
      .art-video-player .art-controls-left {
        margin-left: calc(var(--art-padding) / -1);
      }
      .art-video-player .art-controls-right {
        margin-right: calc(var(--art-padding) / -1);
      }
      .art-video-player .art-control-volume,
      .art-video-player .art-control-quality {
        display: none !important;
      }
    }
  `;
  document.head.appendChild(style);

  return () => {
    style.remove();
  };
}

/**
 * 窄屏把投屏（Chromecast）与画中画（PiP）按钮挪到播放器右上角。
 *
 * 两个按钮在窄屏仍有用，但底栏空间寸土寸金，留在控制栏会把倍速/全屏
 * 挤出可视区。挂载后把它们移出 .art-controls、锚定到播放器右上角，
 * 随控制栏一起淡入淡出；窗口变宽时自动归位到底栏。
 */
export function relocateCornerControlsOnMobile(
  artPlayerRef?: ArtPlayerRefLike,
): Cleanup {
  const styleId = 'art-cast-corner-style';
  let createdStyle: HTMLStyleElement | null = null;
  if (!document.getElementById(styleId)) {
    createdStyle = document.createElement('style');
    createdStyle.id = styleId;
    createdStyle.textContent = `
      .art-video-player .art-control-chromecast.art-cast-corner,
      .art-video-player .art-control-pip.art-cast-corner {
        position: absolute;
        /* 顶部 12~44px 是跳过设置按钮（PlayerContainer top-3 right-3），
           投屏/画中画排在它下方，留 8px 间距 */
        top: 52px;
        right: 10px;
        z-index: 55; /* 高于 video(10)/字幕(20)/弹幕(30)/layer(40)/mask(50)，低于 bottom(60)/loading(70) */
        display: flex;
        align-items: center;
        justify-content: center;
        width: 36px;
        height: 36px;
        cursor: pointer;
        opacity: 0;
        pointer-events: none;
        transition: opacity var(--art-transition-duration) ease;
      }
      /* 画中画排在投屏左侧 */
      .art-video-player .art-control-pip.art-cast-corner {
        right: 52px;
      }
      .art-video-player .art-control-chromecast.art-cast-corner svg,
      .art-video-player .art-control-pip.art-cast-corner svg {
        width: 22px;
        height: 22px;
      }
      .art-video-player.art-control-show .art-control-chromecast.art-cast-corner,
      .art-video-player.art-control-show .art-control-pip.art-cast-corner {
        opacity: 1;
        pointer-events: auto;
      }
    `;
    document.head.appendChild(createdStyle);
  }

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

  // 等待 chromecast 插件/画中画控件挂载（与其他 UI 增强的延迟策略一致）
  let attempts = 0;
  const setupTimer = setInterval(() => {
    sync();
    if (movedButtons.length >= 2 || ++attempts > 20) {
      clearInterval(setupTimer);
    }
  }, 300);

  const onResize = () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(sync);
  };
  window.addEventListener('resize', onResize);

  return () => {
    disposed = true;
    clearInterval(setupTimer);
    window.removeEventListener('resize', onResize);
    cancelAnimationFrame(resizeRaf);
    movedButtons.splice(0).forEach(({ btn, parent, next }) => {
      btn.classList.remove('art-cast-corner');
      if (parent.isConnected) {
        parent.insertBefore(btn, next);
      }
    });
    createdStyle?.remove();
  };
}

/**
 * 优化弹幕控件的 CSS
 * 隐藏弹幕开关按钮和发射器，优化配置面板显示
 */
export function optimizeDanmukuControlsCSS(): Cleanup {
  const styleId = 'danmuku-controls-optimize';
  if (document.getElementById(styleId)) return noop;

  const style = document.createElement('style');
  style.id = styleId;
  style.textContent = `
    /* 隐藏弹幕开关按钮和发射器（移动端也不显示，控制栏空间留给
       播放/时间/倍速/全屏；弹幕显隐入口放设置面板与弹幕管理弹窗） */
    .artplayer-plugin-danmuku .apd-toggle {
      display: none !important;
    }

    .artplayer-plugin-danmuku .apd-emitter {
      display: none !important;
    }

    /* 弹幕配置面板优化：默认严格不可见且禁止事件穿透，防止隐形面板劫持画面点击 */
    .artplayer-plugin-danmuku .apd-config {
      position: relative;
    }

    .artplayer-plugin-danmuku .apd-config-panel,
    .artplayer-plugin-danmuku .apd-style-panel {
      position: absolute !important;
      z-index: 2147483647 !important;
      pointer-events: none !important;
      visibility: hidden !important;
      background: rgba(0, 0, 0, 0.8);
      border-radius: 6px;
      backdrop-filter: blur(10px);
    }

    .artplayer-plugin-danmuku .apd-config-panel *,
    .artplayer-plugin-danmuku .apd-style-panel * {
      pointer-events: none !important;
    }

    /* 底栏自动隐藏或锁屏时禁用配置与音量按钮事件，避免透明底栏下误触展开隐形面板 */
    .art-video-player:not(.art-control-show):not(.art-hover) .artplayer-plugin-danmuku .apd-config,
    .art-video-player:not(.art-control-show):not(.art-hover) .artplayer-plugin-danmuku .apd-style,
    .art-video-player:not(.art-control-show):not(.art-hover) .art-control-volume,
    .art-video-player.art-lock .artplayer-plugin-danmuku .apd-config,
    .art-video-player.art-lock .artplayer-plugin-danmuku .apd-style,
    .art-video-player.art-lock .art-control-volume {
      pointer-events: none !important;
    }

    /* 仅在底栏可见、未拖拽进度条、且 hover 展开时才允许面板及内部控件交互 */
    .art-video-player.art-control-show:not([data-dragging='true']):not(.art-lock) .artplayer-plugin-danmuku .apd-config:hover .apd-config-panel,
    .art-video-player.art-control-show:not([data-dragging='true']):not(.art-lock) .artplayer-plugin-danmuku .apd-config .apd-config-panel:hover,
    .art-video-player.art-hover:not([data-dragging='true']):not(.art-lock) .artplayer-plugin-danmuku .apd-config:hover .apd-config-panel,
    .art-video-player.art-hover:not([data-dragging='true']):not(.art-lock) .artplayer-plugin-danmuku .apd-config .apd-config-panel:hover {
      opacity: 1 !important;
      visibility: visible !important;
      pointer-events: auto !important;
    }

    .art-video-player.art-control-show:not([data-dragging='true']):not(.art-lock) .artplayer-plugin-danmuku .apd-config:hover .apd-config-panel *,
    .art-video-player.art-control-show:not([data-dragging='true']):not(.art-lock) .artplayer-plugin-danmuku .apd-config .apd-config-panel:hover *,
    .art-video-player.art-hover:not([data-dragging='true']):not(.art-lock) .artplayer-plugin-danmuku .apd-config:hover .apd-config-panel *,
    .art-video-player.art-hover:not([data-dragging='true']):not(.art-lock) .artplayer-plugin-danmuku .apd-config .apd-config-panel:hover * {
      pointer-events: auto !important;
    }

    /* 全屏 / 网页全屏模式下的定位优化（Artplayer 实际使用 .art-fullscreen / .art-fullscreen-web） */
    .art-video-player.art-fullscreen .artplayer-plugin-danmuku .apd-config-panel,
    .art-video-player.art-fullscreen-web .artplayer-plugin-danmuku .apd-config-panel {
      position: fixed !important;
      top: auto !important;
      bottom: 80px !important;
      right: 20px !important;
      left: auto !important;
      z-index: 2147483647 !important;
    }
  `;
  document.head.appendChild(style);
  return () => {
    style.remove();
  };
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
  let injectedStyle: HTMLStyleElement | null = null;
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

  const setupTimer = setTimeout(() => {
    playerRoot = getPlayerRoot(artPlayerRef);
    progressControl = (playerRoot?.querySelector('.art-control-progress') ||
      document.querySelector('.art-control-progress')) as HTMLElement | null;
    if (!progressControl) return;

    const addPrecisionCSS = () => {
      if (document.getElementById('danmaku-drag-fix')) return;

      const style = document.createElement('style');
      style.id = 'danmaku-drag-fix';
      style.textContent = `
        /* 确保进度条层级足够高，避免被弹幕面板遮挡 */
        .art-progress {
          position: relative;
          z-index: 1000 !important;
        }

        /* 拖拽进度条期间彻底屏蔽弹幕配置面板、音量面板与画质/倍速选择面板，避免误触 */
        .art-video-player[data-dragging='true'] .artplayer-plugin-danmuku .apd-config-panel,
        .art-video-player[data-dragging='true'] .artplayer-plugin-danmuku .apd-config-panel *,
        .art-video-player[data-dragging='true'] .artplayer-plugin-danmuku .apd-style-panel,
        .art-video-player[data-dragging='true'] .artplayer-plugin-danmuku .apd-style-panel *,
        .art-video-player[data-dragging='true'] .art-control-volume .art-volume-panel,
        .art-video-player[data-dragging='true'] .art-control-volume .art-volume-panel *,
        .art-video-player[data-dragging='true'] .art-control-selector .art-selector-list,
        .art-video-player[data-dragging='true'] .art-control-selector .art-selector-list * {
          opacity: 0 !important;
          pointer-events: none !important;
          visibility: hidden !important;
        }
      `;
      document.head.appendChild(style);
      injectedStyle = style;
    };

    progressControl.addEventListener('mousedown', handleProgressMouseDown);
    document.addEventListener('mousemove', handleDocumentMouseMove);
    document.addEventListener('mouseup', handleDocumentMouseUp);

    addPrecisionCSS();

    resetInterval = setInterval(() => {
      try {
        if (!isDraggingProgress) {
          clearInlinePanelSuppression();
        }
      } catch (error) {
        console.warn('弹幕状态重置失败:', error);
      }
    }, 300000);
  }, 1500);

  return () => {
    clearTimeout(setupTimer);
    if (resetInterval) clearInterval(resetInterval);

    progressControl?.removeEventListener('mousedown', handleProgressMouseDown);
    document.removeEventListener('mousemove', handleDocumentMouseMove);
    document.removeEventListener('mouseup', handleDocumentMouseUp);

    resolveRoot()?.removeAttribute('data-dragging');
    clearInlinePanelSuppression();
    injectedStyle?.remove();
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

  const setupTimer = setTimeout(() => {
    playerRoot = getPlayerRoot(artPlayerRef);
    const scope = playerRoot || document;
    configButton = scope.querySelector('.artplayer-plugin-danmuku .apd-config');
    configPanel = scope.querySelector(
      '.artplayer-plugin-danmuku .apd-config-panel',
    );

    if (!configButton || !configPanel) {
      return;
    }

    configButton.addEventListener('click', handleConfigClick);

    const art = getArtPlayer(artPlayerRef);
    if (art?.on) {
      art.on('resize', handleArtResize);
    }

    window.addEventListener('orientationchange', handleOrientationChange);
    window.addEventListener('resize', handleOrientationChange);
    document.addEventListener('click', handleDocumentClick);
  }, 2000);

  return () => {
    clearTimeout(setupTimer);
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

  const setupTimer = setTimeout(() => {
    const root = getPlayerRoot(artPlayerRef) || document;
    pipControl = root.querySelector('.art-control-pip') as HTMLElement | null;
    if (!pipControl) return;
    if (pipControl.dataset.pipEnhanced === 'true') return;
    pipControl.dataset.pipEnhanced = 'true';

    pipControl.addEventListener('click', handlePipClick, true);
  }, 1200);

  return () => {
    clearTimeout(setupTimer);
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
