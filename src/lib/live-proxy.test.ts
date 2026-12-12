import {
  buildExternalSegmentUrl,
  buildFetchViaProxyUrl,
  getSegmentProxyConfig,
  resolveLiveProxySource,
  resolveSegmentProxy,
} from './live-proxy';

describe('live-proxy', () => {
  it('只接受启用的直播源，保留自定义 UA 和直连开关', () => {
    const base = {
      key: 'live',
      name: '直播',
      url: 'https://example.org',
      from: 'custom' as const,
    };
    const config = {
      LiveConfig: [
        base,
        { ...base, key: 'disabled', disabled: true },
        { ...base, key: 'custom', ua: 'CustomAgent', direct: true },
      ],
    };
    expect(resolveLiveProxySource(config, null)).toBeNull();
    expect(resolveLiveProxySource(config, 'disabled')).toBeNull();
    expect(resolveLiveProxySource(config, 'live')).toEqual({
      ua: 'AptvPlayer/1.4.10',
      direct: false,
    });
    expect(resolveLiveProxySource(config, 'custom')).toEqual({
      ua: 'CustomAgent',
      direct: true,
    });
  });

  describe('resolveSegmentProxy', () => {
    it('管理后台配置优先于环境变量', () => {
      const resolved = resolveSegmentProxy(
        {
          LiveProxyConfig: {
            baseUrl: 'https://admin.example/seg',
            token: 'admintoken',
          },
        },
        {
          SEGMENT_PROXY_BASE: 'https://env.example/seg',
          SEGMENT_PROXY_TOKEN: 'envtoken',
        },
      );
      expect(resolved).toEqual({
        baseUrl: 'https://admin.example/seg',
        token: 'admintoken',
      });
    });

    it('后台未配置时回落环境变量，均为空则返回 null', () => {
      expect(
        resolveSegmentProxy(
          { LiveProxyConfig: { baseUrl: '', token: '' } },
          { SEGMENT_PROXY_BASE: 'https://env.example/seg' },
        ),
      ).toEqual({ baseUrl: 'https://env.example/seg', token: '' });
      expect(resolveSegmentProxy(null, {})).toBeNull();
    });

    it('后台配置非法地址时返回 null（走内置代理）', () => {
      expect(
        resolveSegmentProxy({ LiveProxyConfig: { baseUrl: 'not-a-url' } }, {}),
      ).toBeNull();
    });
  });

  describe('getSegmentProxyConfig', () => {
    it('未配置时返回 null（走内置代理）', () => {
      expect(getSegmentProxyConfig({})).toBeNull();
      expect(getSegmentProxyConfig({ SEGMENT_PROXY_BASE: '' })).toBeNull();
      expect(getSegmentProxyConfig({ SEGMENT_PROXY_BASE: '  ' })).toBeNull();
    });

    it('非法配置返回 null', () => {
      expect(
        getSegmentProxyConfig({ SEGMENT_PROXY_BASE: 'not-a-url' }),
      ).toBeNull();
      expect(
        getSegmentProxyConfig({ SEGMENT_PROXY_BASE: 'ftp://x.example' }),
      ).toBeNull();
    });

    it('合法配置去掉末尾斜杠并保留 token', () => {
      expect(
        getSegmentProxyConfig({
          SEGMENT_PROXY_BASE: 'https://124.220.134.40:9447/',
          SEGMENT_PROXY_TOKEN: ' abc123 ',
        }),
      ).toEqual({ baseUrl: 'https://124.220.134.40:9447', token: 'abc123' });
      expect(
        getSegmentProxyConfig({ SEGMENT_PROXY_BASE: 'http://10.0.0.1:8100' }),
      ).toEqual({ baseUrl: 'http://10.0.0.1:8100', token: '' });
    });
  });

  describe('buildExternalSegmentUrl / buildFetchViaProxyUrl', () => {
    const config = { baseUrl: 'https://124.220.134.40:9447', token: 'tok' };

    it('分片地址指向 /segment 并编码 url/ua/token 参数', () => {
      const url = buildExternalSegmentUrl(
        config,
        'http://src.example/live/0.ts',
        'Aptv Player/1.0',
      );
      const parsed = new URL(url);
      expect(`${parsed.protocol}//${parsed.host}`).toBe(
        'https://124.220.134.40:9447',
      );
      expect(parsed.pathname).toBe('/segment');
      expect(parsed.searchParams.get('url')).toBe(
        'http://src.example/live/0.ts',
      );
      expect(parsed.searchParams.get('ua')).toBe('Aptv Player/1.0');
      expect(parsed.searchParams.get('token')).toBe('tok');
    });

    it('代取地址指向 /fetch', () => {
      const url = buildFetchViaProxyUrl(
        config,
        'http://src.example/index.m3u8?k=1',
        '',
      );
      const parsed = new URL(url);
      expect(parsed.pathname).toBe('/fetch');
      expect(parsed.searchParams.get('url')).toBe(
        'http://src.example/index.m3u8?k=1',
      );
      // 无 ua 时不带 ua 参数，token 保留
      expect(parsed.searchParams.has('ua')).toBe(false);
      expect(parsed.searchParams.get('token')).toBe('tok');
    });

    it('无 token 时不带 token 参数', () => {
      const url = buildExternalSegmentUrl(
        { baseUrl: 'https://p.example', token: '' },
        'http://s/x.ts',
        'ua',
      );
      expect(new URL(url).searchParams.has('token')).toBe(false);
    });
  });
});
