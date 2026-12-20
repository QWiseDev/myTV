/**
 * 播放器 UI 覆写样式模板与引用计数挂载器：
 * 将原先内联在 playerUiEnhancements.ts 的 5 段 CSS 集中管理，
 * 并通过引用计数避免播放器重建时新旧实例清理互相误删仍在使用的样式标签。
 */

export const COMPACT_CONTROLS_MAX_WIDTH = 767;

export const CONTROL_SELECTOR_INTERACTION_STYLE_ID =
  'art-selector-interaction-fix';
export const CONTROL_SELECTOR_INTERACTION_CSS = `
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

export const MOBILE_CONTROLS_SLIM_STYLE_ID = 'art-mobile-controls-slim';
export const MOBILE_CONTROLS_SLIM_CSS = `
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

export const CAST_CORNER_STYLE_ID = 'art-cast-corner-style';
export const CAST_CORNER_CSS = `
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

export const DANMUKU_CONTROLS_OPTIMIZE_STYLE_ID = 'danmuku-controls-optimize';
export const DANMUKU_CONTROLS_OPTIMIZE_CSS = `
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

export const DANMAKU_DRAG_FIX_STYLE_ID = 'danmaku-drag-fix';
export const DANMAKU_DRAG_FIX_CSS = `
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

export const FULLSCREEN_TOP_TITLE_STYLE_ID = 'art-fullscreen-top-title-style';
export const FULLSCREEN_TOP_TITLE_CSS = `
  /* 全屏 / 网页全屏顶部标题栏（普通模式由 PlayerContainer 外层渲染，此处仅在全屏态启用） */
  .art-video-player .art-top-title-bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 55;
    display: none;
    align-items: center;
    gap: 8px;
    padding: 14px 20px 24px;
    background: linear-gradient(
      to bottom,
      rgba(0, 0, 0, 0.72) 0%,
      rgba(0, 0, 0, 0.32) 65%,
      transparent 100%
    );
    color: rgba(255, 255, 255, 0.95);
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.3s ease;
    box-sizing: border-box;
  }

  .art-video-player.art-fullscreen .art-top-title-bar,
  .art-video-player.art-fullscreen-web .art-top-title-bar {
    display: flex;
  }

  .art-video-player.art-fullscreen.art-control-show:not(.art-lock) .art-top-title-bar,
  .art-video-player.art-fullscreen.art-hover:not(.art-lock) .art-top-title-bar,
  .art-video-player.art-fullscreen-web.art-control-show:not(.art-lock) .art-top-title-bar,
  .art-video-player.art-fullscreen-web.art-hover:not(.art-lock) .art-top-title-bar {
    opacity: 1;
  }

  .art-video-player .art-top-title-main {
    flex-shrink: 0;
    max-width: 42%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 16px;
    font-weight: 600;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  }

  .art-video-player .art-top-title-ep {
    flex-shrink: 0;
    white-space: nowrap;
    font-size: 14px;
    color: rgba(255, 255, 255, 0.8);
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  }

  .art-video-player .art-top-title-sep {
    flex-shrink: 0;
    font-size: 13px;
    color: rgba(255, 255, 255, 0.45);
  }

  .art-video-player .art-top-title-sub {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
    color: rgba(255, 255, 255, 0.85);
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  }

  @media (max-width: ${COMPACT_CONTROLS_MAX_WIDTH}px) {
    .art-video-player .art-top-title-bar {
      padding: 10px 14px 18px;
      gap: 6px;
    }
    .art-video-player .art-top-title-main {
      font-size: 14px;
    }
    .art-video-player .art-top-title-ep,
    .art-video-player .art-top-title-sub {
      font-size: 12px;
    }
  }
`;

const styleRefCounts = new Map<string, number>();

/**
 * 引用计数式挂载 `<style>` 标签：
 * 同一 styleId 并发挂载时复用同一节点并累加计数，仅在最后一个持有者释放时移除 DOM 节点。
 */
export function mountManagedStyle(
  styleId: string,
  cssText: string,
): () => void {
  if (typeof document === 'undefined') return () => undefined;

  let existing = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!existing) {
    existing = document.createElement('style');
    existing.id = styleId;
    existing.textContent = cssText;
    document.head.appendChild(existing);
    styleRefCounts.set(styleId, 1);
  } else {
    styleRefCounts.set(styleId, (styleRefCounts.get(styleId) ?? 0) + 1);
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const nextCount = (styleRefCounts.get(styleId) ?? 1) - 1;
    if (nextCount <= 0) {
      styleRefCounts.delete(styleId);
      const node = document.getElementById(styleId);
      node?.remove();
    } else {
      styleRefCounts.set(styleId, nextCount);
    }
  };
}
