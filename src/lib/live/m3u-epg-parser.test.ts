/**
 * @jest-environment node
 */

jest.mock('@/lib/url-safety', () => ({
  ...jest.requireActual('@/lib/url-safety'),
  safeFetch: jest.fn(),
}));

import { safeFetch } from '@/lib/url-safety';

import { createTvgIdMatcher, parseEpg } from './epg-parser';
import { parseM3U } from './m3u-parser';

const mockSafeFetch = safeFetch as jest.MockedFunction<typeof safeFetch>;

describe('live m3u & epg parser', () => {
  beforeEach(() => {
    mockSafeFetch.mockReset();
  });

  test('parseM3U skips #EXTVLCOPT / #KODIPROP metadata lines and deduplicates mirror lines', () => {
    const content = [
      '#EXTM3U x-tvg-url="https://epg.example/guide.xml,https://backup"',
      '#EXTINF:-1 tvg-id="cctv1" group-title="央视",CCTV-1',
      '#EXTVLCOPT:http-user-agent=CustomUA',
      '#KODIPROP:inputstream.adaptive.manifest_type=hls',
      'https://stream.example/cctv1-a.m3u8',
      '#EXTINF:-1 tvg-id="cctv1" group-title="央视",CCTV-1',
      'https://stream.example/cctv1-b.m3u8',
      '#EXTINF:-1 tvg-id="broken",无地址频道',
      '#EXTINF:-1 tvg-id="bjtv",北京卫视',
      'https://stream.example/bj.m3u8',
    ].join('\n');

    const parsed = parseM3U('src', content);
    expect(parsed.tvgUrl).toBe('https://epg.example/guide.xml');
    expect(parsed.channels).toHaveLength(3);
    expect(parsed.channels[0].url).toBe('https://stream.example/cctv1-a.m3u8');
    expect(parsed.channels[1].url).toBe('https://stream.example/cctv1-b.m3u8');
    expect(parsed.channels[0].id).not.toBe(parsed.channels[1].id);
    expect(parsed.channels[2].name).toBe('北京卫视');
  });

  test('createTvgIdMatcher supports exact, normalized, and partial matches', () => {
    const matcher = createTvgIdMatcher(['CCTV-1 高清', '北京卫视']);
    expect(matcher.findMatch('CCTV-1 高清')).toBe('CCTV-1 高清');
    expect(matcher.findMatch('cctv1')).toBe('CCTV-1 高清');
    expect(matcher.findMatch('北京')).toBe('北京卫视');
    expect(matcher.findMatch('未知')).toBeNull();
  });

  test('parseEpg handles single-line and multi-line programme XML and cancels non-ok body', async () => {
    const cancel = jest.fn(async () => undefined);
    mockSafeFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      headers: new Headers(),
      body: { cancel },
    } as unknown as Response);
    expect(await parseEpg('https://epg.example/fail.xml', 'UA', ['a'])).toEqual(
      {},
    );
    expect(cancel).toHaveBeenCalledTimes(1);

    const xml = [
      '<channel id="a">',
      '<programme channel="a" start="100" stop="200"><title lang="zh">单行新闻</title></programme>',
      '<programme channel="a" start="200" stop="300">',
      '<title>多行节目</title>',
      '</programme>',
    ].join('\n');
    mockSafeFetch.mockResolvedValueOnce(new Response(xml));

    expect(await parseEpg('https://epg.example/ok.xml', 'UA', ['a'])).toEqual({
      a: [
        { start: '100', end: '200', title: '单行新闻' },
        { start: '200', end: '300', title: '多行节目' },
      ],
    });
  });
});
