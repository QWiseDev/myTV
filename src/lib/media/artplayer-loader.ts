import {
  type ArtplayerCdnConstructor,
  type DanmukuCdnPluginFactory,
  loadArtplayerModule,
  loadDanmukuPluginModule,
  loadHlsModule,
  preconnectPlayerCdn,
} from './player-cdn-loader';

export type ArtplayerConstructor = ArtplayerCdnConstructor;
export type DanmukuPluginFactory = DanmukuCdnPluginFactory;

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

export const defaultArtplayerLoaders: ArtplayerModuleLoaders = {
  loadArtplayer: () =>
    loadArtplayerModule().then((ArtplayerCtor) => ({
      default: ArtplayerCtor,
    })),
  loadDanmukuPlugin: () =>
    loadDanmukuPluginModule().then((plugin) => ({
      default: normalizeDanmukuPluginFactory(plugin),
    })),
};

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
  if (loaders === defaultArtplayerLoaders) {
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
  if (loaders === defaultArtplayerLoaders) {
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
  loaders: ArtplayerModuleLoaders = defaultArtplayerLoaders,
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
  loaders: ArtplayerModuleLoaders = defaultArtplayerLoaders,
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

const defaultCoreHlsLoader = () => loadHlsModule();

/**
 * 并行预加载播放器核心运行时（Artplayer + 弹幕插件 + hls.js），
 * 位于 lib/media 层，供全站路由预热（play-prefetch.client）与播放页共用。
 */
export function preloadPlayerModules(
  loaders: ArtplayerModuleLoaders = defaultArtplayerLoaders,
  loadHlsRuntime: () => Promise<unknown> = defaultCoreHlsLoader,
) {
  preconnectPlayerCdn();
  preloadArtplayerModules(loaders);
  if (!canUseWindow()) {
    return;
  }
  if (loadHlsRuntime === defaultCoreHlsLoader) {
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
