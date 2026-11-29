import { preconnectMediaUrl, resetMediaPreconnects } from './mediaPreconnect';

describe('mediaPreconnect', () => {
  beforeEach(() => {
    resetMediaPreconnects();
  });

  afterEach(() => {
    resetMediaPreconnects();
  });

  test('injects deduplicated preconnect and dns-prefetch links for external media origin', () => {
    preconnectMediaUrl('https://cdn-a.example.com/hls/ep1.m3u8');
    preconnectMediaUrl('https://cdn-a.example.com/hls/ep2.m3u8');

    const preconnectLinks = document.head.querySelectorAll(
      'link[rel="preconnect"][data-play-preconnect]',
    );
    const dnsLinks = document.head.querySelectorAll(
      'link[rel="dns-prefetch"][data-play-preconnect]',
    );

    expect(preconnectLinks).toHaveLength(1);
    expect(dnsLinks).toHaveLength(1);
    expect(preconnectLinks[0].getAttribute('href')).toBe(
      'https://cdn-a.example.com',
    );
  });

  test('ignores invalid, non-http, and same-origin urls', () => {
    preconnectMediaUrl('');
    preconnectMediaUrl('magnet:?xt=urn:btih:123');
    preconnectMediaUrl('/api/proxy?url=test');
    preconnectMediaUrl(`${window.location.origin}/local.m3u8`);

    expect(
      document.head.querySelectorAll('link[data-play-preconnect]'),
    ).toHaveLength(0);
  });

  test('evicts oldest origin links when exceeding max preconnect limit', () => {
    preconnectMediaUrl('https://cdn-1.example.com/a.m3u8');
    preconnectMediaUrl('https://cdn-2.example.com/a.m3u8');
    preconnectMediaUrl('https://cdn-3.example.com/a.m3u8');
    preconnectMediaUrl('https://cdn-4.example.com/a.m3u8');
    preconnectMediaUrl('https://cdn-5.example.com/a.m3u8');

    const preconnectHrefs = Array.from(
      document.head.querySelectorAll(
        'link[rel="preconnect"][data-play-preconnect]',
      ),
    ).map((link) => link.getAttribute('href'));

    expect(preconnectHrefs).toEqual([
      'https://cdn-2.example.com',
      'https://cdn-3.example.com',
      'https://cdn-4.example.com',
      'https://cdn-5.example.com',
    ]);
  });
});
