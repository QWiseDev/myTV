export type {
  ArtplayerCdnConstructor,
  CdnLibraryDescriptor,
  DanmukuCdnPluginFactory,
  HlsConstructor,
  LoadLibraryOptions,
} from '@/lib/media/player-cdn-loader';
export {
  ARTPLAYER_CDN_DESCRIPTOR,
  DANMUKU_CDN_DESCRIPTOR,
  DEFAULT_PLAYER_CDN_BASES,
  HLS_CDN_DESCRIPTOR,
  loadArtplayerModule,
  loadCdnLibraryWithFallback,
  loadDanmukuPluginModule,
  loadHlsModule,
  loadScriptWithTimeout,
  preconnectPlayerCdn,
  resetPlayerCdnLoaderForTests,
  resolvePlayerCdnBases,
} from '@/lib/media/player-cdn-loader';
