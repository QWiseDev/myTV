import type Artplayer from 'artplayer';

import {
  loadArtplayerModule,
  loadDanmukuPluginModule,
  loadHlsModule,
  preconnectPlayerCdn,
} from './playerCdnLoader';

export type ArtplayerConstructor = (new (
  option: ConstructorParameters<typeof Artplayer>[0],
) => Artplayer) & {
  PLAYBACK_RATE: number[];
  FULLSCREEN_WEB_IN_BODY: boolean;
  USE_RAF: boolean;
  REMOVE_SRC_WHEN_DESTROY: boolean;
};
export type DanmukuPluginFactory = (
  config: ReturnType<
    typeof import('@/app/play/utils/danmakuConfig').getOptimizedDanmakuConfig
  >,
) => unknown;

export type ArtplayerRuntimeModules = {
  Artplayer: ArtplayerConstructor;
  artplayerPluginDanmuku: DanmukuPluginFactory;
};

export type ArtplayerModuleLoaders = {
  loadArtplayer: () => Promise<{ default: ArtplayerConstructor }>;
  loadDanmukuPlugin: () => Promise<{ default: DanmukuPluginFactory }>;
};

declare global {
  interface Window {
    DynamicArtplayer?: ArtplayerConstructor;
    DynamicArtplayerPluginDanmuku?: DanmukuPluginFactory;
  }
}

function normalizeDanmukuPluginFactory(plugin: unknown): DanmukuPluginFactory {
  if (typeof plugin !== 'function') {
    throw new TypeError('Invalid artplayer-plugin-danmuku module');
  }

  return plugin as DanmukuPluginFactory;
}

const defaultLoaders: ArtplayerModuleLoaders = {
  loadArtplayer: () =>
    loadArtplayerModule().then((ArtplayerCtor) => ({
      default: ArtplayerCtor as ArtplayerConstructor,
    })),
  loadDanmukuPlugin: () =>
    loadDanmukuPluginModule().then((plugin) => ({
      default: normalizeDanmukuPluginFactory(plugin),
    })),
};

// 默认 loader 的飞行中 Promise 去重：确保路由级 preload 与播放器初始化复用同一加载任务
let pendingDefaultArtplayer: Promise<ArtplayerConstructor> | null = null;
let pendingDefaultDanmuku: Promise<DanmukuPluginFactory> | null = null;
let pendingDefaultHlsRuntime: Promise<unknown> | null = null;

function canUseWindow() {
  return typeof window !== 'undefined';
}

function loadArtplayerSingle(
  loaders: ArtplayerModuleLoaders,
): Promise<ArtplayerConstructor> {
  if (canUseWindow() && window.DynamicArtplayer) {
    return Promise.resolve(window.DynamicArtplayer);
  }
  if (loaders === defaultLoaders) {
    if (!pendingDefaultArtplayer) {
      pendingDefaultArtplayer = loaders
        .loadArtplayer()
        .then((module) => {
          if (canUseWindow()) {
            window.DynamicArtplayer = module.default;
          }
          return module.default;
        })
        .catch((error) => {
          pendingDefaultArtplayer = null;
          throw error;
        });
    }
    return pendingDefaultArtplayer;
  }
  return loaders.loadArtplayer().then((module) => {
    if (canUseWindow()) {
      window.DynamicArtplayer = module.default;
    }
    return module.default;
  });
}

function loadDanmukuSingle(
  loaders: ArtplayerModuleLoaders,
): Promise<DanmukuPluginFactory> {
  if (canUseWindow() && window.DynamicArtplayerPluginDanmuku) {
    return Promise.resolve(window.DynamicArtplayerPluginDanmuku);
  }
  if (loaders === defaultLoaders) {
    if (!pendingDefaultDanmuku) {
      pendingDefaultDanmuku = loaders
        .loadDanmukuPlugin()
        .then((module) => {
          if (canUseWindow()) {
            window.DynamicArtplayerPluginDanmuku = module.default;
          }
          return module.default;
        })
        .catch((error) => {
          pendingDefaultDanmuku = null;
          throw error;
        });
    }
    return pendingDefaultDanmuku;
  }
  return loaders.loadDanmukuPlugin().then((module) => {
    if (canUseWindow()) {
      window.DynamicArtplayerPluginDanmuku = module.default;
    }
    return module.default;
  });
}

export function getCachedArtplayerModules(): ArtplayerRuntimeModules | null {
  if (
    !canUseWindow() ||
    !window.DynamicArtplayer ||
    !window.DynamicArtplayerPluginDanmuku
  ) {
    return null;
  }

  return {
    Artplayer: window.DynamicArtplayer,
    artplayerPluginDanmuku: window.DynamicArtplayerPluginDanmuku,
  };
}

export async function loadArtplayerModules(
  loaders: ArtplayerModuleLoaders = defaultLoaders,
): Promise<ArtplayerRuntimeModules> {
  const cached = getCachedArtplayerModules();
  if (cached) {
    return cached;
  }

  const [Artplayer, artplayerPluginDanmuku] = await Promise.all([
    loadArtplayerSingle(loaders),
    loadDanmukuSingle(loaders),
  ]);

  if (canUseWindow()) {
    window.DynamicArtplayer = Artplayer;
    window.DynamicArtplayerPluginDanmuku = artplayerPluginDanmuku;
  }

  return { Artplayer, artplayerPluginDanmuku };
}

export function preloadArtplayerModules(
  loaders: ArtplayerModuleLoaders = defaultLoaders,
) {
  if (!canUseWindow() || getCachedArtplayerModules()) {
    return;
  }

  if (!window.DynamicArtplayer) {
    void loadArtplayerSingle(loaders).catch(() => undefined);
  }

  if (!window.DynamicArtplayerPluginDanmuku) {
    void loadDanmukuSingle(loaders).catch(() => undefined);
  }
}

const defaultLoadHlsRuntime = () =>
  Promise.all([loadHlsModule(), import('@/app/play/utils/hlsConfig')]);

/**
 * 并行预加载播放页关键运行时（Artplayer + 弹幕插件 + hls.js + HLS 配置模块），
 * 优先走国内线路优化 CDN（带 SRI 与本地自动回退），避免等详情就绪后再串行拉取脚本，缩短首帧起播时间。
 */
export function preloadPlayerModules(
  loaders: ArtplayerModuleLoaders = defaultLoaders,
  loadHlsRuntime: () => Promise<unknown> = defaultLoadHlsRuntime,
) {
  preconnectPlayerCdn();
  preloadArtplayerModules(loaders);
  if (!canUseWindow()) {
    return;
  }
  if (loadHlsRuntime === defaultLoadHlsRuntime) {
    if (!pendingDefaultHlsRuntime) {
      pendingDefaultHlsRuntime = loadHlsRuntime().catch(() => {
        pendingDefaultHlsRuntime = null;
        return undefined;
      });
    }
    return;
  }
  void loadHlsRuntime().catch(() => undefined);
}
