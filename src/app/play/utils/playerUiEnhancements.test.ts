import {
  applyAllUiEnhancements,
  fixControlSelectorInteraction,
  fixDanmakuProgressConflict,
  optimizeDanmukuControlsCSS,
} from './playerUiEnhancements';

describe('playerUiEnhancements', () => {
  type ArtPlayerRef = {
    current: {
      on: jest.Mock;
      __uiEnhancementsCleanup?: () => void;
    };
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    document.body.innerHTML = `
      <div class="art-video-player">
        <div class="art-control-progress"></div>
        <div class="artplayer-plugin-danmuku">
          <button class="apd-config"></button>
          <div class="apd-config-panel"></div>
        </div>
      </div>
    `;
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    document.body.innerHTML = '';
    document.head
      .querySelectorAll(
        '#danmaku-drag-fix, #danmuku-controls-optimize, #art-selector-interaction-fix',
      )
      .forEach((node) => node.remove());
    jest.restoreAllMocks();
  });

  test('removes progress conflict listeners and interval on cleanup', () => {
    const progressControl = document.querySelector(
      '.art-control-progress',
    ) as HTMLElement;
    const removeProgressListener = jest.spyOn(
      progressControl,
      'removeEventListener',
    );
    const removeDocumentListener = jest.spyOn(document, 'removeEventListener');

    const cleanup = fixDanmakuProgressConflict();
    jest.advanceTimersByTime(1500);

    const playerRoot = document.querySelector(
      '.art-video-player',
    ) as HTMLElement;
    expect(document.getElementById('danmaku-drag-fix')).not.toBeNull();
    progressControl.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    expect(playerRoot.getAttribute('data-dragging')).toBe('true');
    document.dispatchEvent(new MouseEvent('mouseup'));
    expect(playerRoot.hasAttribute('data-dragging')).toBe(false);

    cleanup();

    expect(document.getElementById('danmaku-drag-fix')).toBeNull();
    expect(removeProgressListener).toHaveBeenCalledWith(
      'mousedown',
      expect.any(Function),
    );
    expect(removeDocumentListener).toHaveBeenCalledWith(
      'mousemove',
      expect.any(Function),
    );
    expect(removeDocumentListener).toHaveBeenCalledWith(
      'mouseup',
      expect.any(Function),
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  test('injects and cleans up danmaku controls CSS without enabling ghost pointer-events on hidden panels', () => {
    const cleanup = optimizeDanmukuControlsCSS();
    const style = document.getElementById('danmuku-controls-optimize');
    const css = style?.textContent || '';

    expect(style).not.toBeNull();
    expect(css).toContain('.art-video-player.art-fullscreen');
    expect(css).toContain('.art-video-player.art-fullscreen-web');
    // 面板默认必须禁用事件并隐藏，防止未展开或底栏隐藏时劫持画面点击误关滚动弹幕
    expect(css).toContain('pointer-events: none !important;');
    expect(css).toContain('visibility: hidden !important;');
    expect(css).toContain(
      '.art-video-player:not(.art-control-show):not(.art-hover) .artplayer-plugin-danmuku .apd-config',
    );
    expect(css).toContain(
      '.art-video-player:not(.art-control-show):not(.art-hover) .art-control-volume',
    );
    expect(css).not.toMatch(
      /\.art-video-player\.art-fullscreen\s+\.artplayer-plugin-danmuku\s+\.apd-config-panel\s+\*/,
    );

    cleanup();
    expect(document.getElementById('danmuku-controls-optimize')).toBeNull();
  });

  test('fixDanmakuProgressConflict does not force inline pointer-events on .apd-config or unconditional child pointer-events', () => {
    const cleanup = fixDanmakuProgressConflict();
    jest.advanceTimersByTime(2000);

    const configBtn = document.querySelector(
      '.artplayer-plugin-danmuku .apd-config',
    ) as HTMLElement;
    const dragStyle = document.getElementById('danmaku-drag-fix');
    const css = dragStyle?.textContent || '';

    expect(configBtn.style.pointerEvents).toBe('');
    expect(css).not.toContain('.apd-config-panel .apd-mode');
    expect(css).not.toContain('.apd-config-panel .apd-slider');
    expect(css).toContain('.art-control-volume .art-volume-panel');
    expect(css).toContain('.art-control-selector .art-selector-list');

    cleanup();
  });

  test('fixControlSelectorInteraction only enables overflow:visible when controls are shown and disables hidden controls', () => {
    const cleanup = fixControlSelectorInteraction();
    const style = document.getElementById('art-selector-interaction-fix');
    const css = style?.textContent || '';

    expect(style).not.toBeNull();
    expect(css).toContain(
      '.art-video-player.art-control-show:not(.art-lock) .art-bottom',
    );
    expect(css).not.toMatch(/\.art-video-player\s+\.art-bottom\s*\{/);
    expect(css).toContain(
      '.art-video-player:not(.art-control-show):not(.art-hover) .art-controls',
    );
    expect(css).toContain(
      '.art-video-player:not(.art-control-show):not(.art-hover) .art-selector-list',
    );

    cleanup();
    expect(document.getElementById('art-selector-interaction-fix')).toBeNull();
  });

  test('returns a single cleanup function for all UI enhancements', () => {
    const artPlayerRef: ArtPlayerRef = { current: { on: jest.fn() } };

    const cleanup = applyAllUiEnhancements(artPlayerRef);

    expect(typeof cleanup).toBe('function');
    expect(typeof artPlayerRef.current.__uiEnhancementsCleanup).toBe(
      'function',
    );
    cleanup();
  });

  test('attaches progress conflict fix immediately via MutationObserver when DOM mounts later', async () => {
    document.body.innerHTML = '<div class="art-video-player"></div>';
    const cleanup = fixDanmakuProgressConflict();
    expect(document.getElementById('danmaku-drag-fix')).toBeNull();

    const playerRoot = document.querySelector(
      '.art-video-player',
    ) as HTMLElement;
    const progress = document.createElement('div');
    progress.className = 'art-control-progress';
    playerRoot.appendChild(progress);

    // 仅等待微任务（无需 1500ms 盲等定时器）即可完成绑定
    await Promise.resolve();
    expect(document.getElementById('danmaku-drag-fix')).not.toBeNull();

    cleanup();
    expect(document.getElementById('danmaku-drag-fix')).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });
});
