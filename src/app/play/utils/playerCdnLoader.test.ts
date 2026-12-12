import {
  ARTPLAYER_CDN_DESCRIPTOR,
  DEFAULT_PLAYER_CDN_BASES,
  loadCdnLibraryWithFallback,
  preconnectPlayerCdn,
  resetPlayerCdnLoaderForTests,
  resolvePlayerCdnBases,
} from '@/lib/media/player-cdn-loader';

describe('playerCdnLoader', () => {
  beforeEach(() => {
    resetPlayerCdnLoaderForTests();
    delete window.Artplayer;
    delete window.artplayerPluginDanmuku;
    delete window.Hls;
    document.head.innerHTML = '';
  });

  afterEach(() => {
    resetPlayerCdnLoaderForTests();
    delete window.Artplayer;
    delete window.artplayerPluginDanmuku;
    delete window.Hls;
    document.head.innerHTML = '';
  });

  it('resolves default China-optimized CDN bases and supports env overrides or disable flags', () => {
    expect(resolvePlayerCdnBases(undefined)).toEqual([
      ...DEFAULT_PLAYER_CDN_BASES,
    ]);
    expect(resolvePlayerCdnBases('off')).toEqual([]);
    expect(resolvePlayerCdnBases('none')).toEqual([]);
    expect(
      resolvePlayerCdnBases(
        'https://cdn.example.com/npm/ , https://backup.example.com/npm',
      ),
    ).toEqual([
      'https://cdn.example.com/npm',
      'https://backup.example.com/npm',
    ]);
  });

  it('fails over across CDN mirrors and remembers the fastest healthy mirror', async () => {
    const fakeCtor = jest.fn() as unknown as typeof window.Artplayer;
    const triedUrls: string[] = [];

    const result = await loadCdnLibraryWithFallback(ARTPLAYER_CDN_DESCRIPTOR, {
      cdnBases: ['https://bad.cdn.example/npm', 'https://good.cdn.example/npm'],
      scriptLoader: async (src, integrity) => {
        triedUrls.push(src);
        expect(integrity).toBe(ARTPLAYER_CDN_DESCRIPTOR.integrity);
        if (src.startsWith('https://bad.cdn.example')) {
          throw new Error('timeout');
        }
        window.Artplayer = fakeCtor;
      },
    });

    expect(result).toBe(fakeCtor);
    expect(triedUrls).toEqual([
      'https://bad.cdn.example/npm/artplayer@5.4.0/dist/artplayer.js',
      'https://good.cdn.example/npm/artplayer@5.4.0/dist/artplayer.js',
    ]);

    // 后续加载应优先命中上次成功的节点
    delete window.Artplayer;
    const secondTried: string[] = [];
    await loadCdnLibraryWithFallback(ARTPLAYER_CDN_DESCRIPTOR, {
      cdnBases: ['https://bad.cdn.example/npm', 'https://good.cdn.example/npm'],
      scriptLoader: async (src) => {
        secondTried.push(src);
        window.Artplayer = fakeCtor;
      },
    });
    expect(secondTried).toEqual([
      'https://good.cdn.example/npm/artplayer@5.4.0/dist/artplayer.js',
    ]);
  });

  it('falls back to local dynamic import when all external CDNs fail', async () => {
    const localCtor = jest.fn();
    const loadLocal = jest.fn().mockResolvedValue(localCtor);

    const result = await loadCdnLibraryWithFallback(
      {
        ...ARTPLAYER_CDN_DESCRIPTOR,
        loadLocal,
      },
      {
        cdnBases: [
          'https://broken1.example/npm',
          'https://broken2.example/npm',
        ],
        scriptLoader: async () => {
          throw new Error('network error');
        },
      },
    );

    expect(result).toBe(localCtor);
    expect(loadLocal).toHaveBeenCalledTimes(1);
    expect(window.Artplayer).toBe(localCtor);
  });

  it('injects preconnect link once per origin', () => {
    preconnectPlayerCdn(['https://cdn.jsdmirror.com/npm']);
    preconnectPlayerCdn(['https://cdn.jsdmirror.com/npm']);

    const links = document.head.querySelectorAll('link[rel="preconnect"]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('https://cdn.jsdmirror.com');
  });
});
