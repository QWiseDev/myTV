import {
  type ArtplayerModuleLoaders,
  defaultArtplayerLoaders,
  preloadPlayerModules as preloadCorePlayerModules,
} from '@/lib/media/artplayer-loader';
import { loadHlsModule } from '@/lib/media/player-cdn-loader';

export type {
  ArtplayerConstructor,
  ArtplayerModuleLoaders,
  ArtplayerRuntimeModules,
  DanmukuPluginFactory,
} from '@/lib/media/artplayer-loader';
export {
  getCachedArtplayerModules,
  loadArtplayerModules,
  preloadArtplayerModules,
} from '@/lib/media/artplayer-loader';

let pendingDefaultHlsRuntime: Promise<unknown> | null = null;

const defaultLoadHlsRuntime = () =>
  Promise.all([loadHlsModule(), import('@/app/play/utils/hlsConfig')]);

/**
 * 并行预加载播放页关键运行时（Artplayer + 弹幕插件 + hls.js + play 侧 HLS 配置模块）。
 */
export function preloadPlayerModules(
  loaders: ArtplayerModuleLoaders = defaultArtplayerLoaders,
  loadHlsRuntime: () => Promise<unknown> = defaultLoadHlsRuntime,
) {
  if (loadHlsRuntime === defaultLoadHlsRuntime) {
    preloadCorePlayerModules(loaders, () => {
      if (!pendingDefaultHlsRuntime) {
        pendingDefaultHlsRuntime = defaultLoadHlsRuntime().catch(() => {
          pendingDefaultHlsRuntime = null;
          return undefined;
        });
      }
      return pendingDefaultHlsRuntime;
    });
    return;
  }
  preloadCorePlayerModules(loaders, loadHlsRuntime);
}
