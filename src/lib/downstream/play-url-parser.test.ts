/**
 * @jest-environment node
 */

jest.mock('@/lib/deployment.server', () => ({
  policy: jest.fn(),
}));

import { policy } from '@/lib/deployment.server';

import { parseSpecialSourceDetailHtml } from './detail';
import {
  calculateRelevanceScore,
  normalizeVodYear,
  parseVodPlayUrl,
} from './play-url-parser';
import { limitedSearch } from './search-limiter';

const mockPolicy = policy as jest.MockedFunction<typeof policy>;

describe('downstream parser & limiter', () => {
  beforeEach(() => {
    mockPolicy.mockReset();
  });

  test('normalizeVodYear handles numbers, strings, and empty values without throwing', () => {
    expect(normalizeVodYear(2025)).toBe('2025');
    expect(normalizeVodYear('2024-05-01')).toBe('2024');
    expect(normalizeVodYear('')).toBe('unknown');
    expect(normalizeVodYear(undefined)).toBe('unknown');
    expect(normalizeVodYear(Number.NaN)).toBe('unknown');
  });

  test('parseVodPlayUrl picks the longest valid media playlist', () => {
    const parsed = parseVodPlayUrl(
      '预告$https://a.example/page.html$$$第1集$https://a.example/1.m3u8#第2集$https://a.example/2.mp4',
    );
    expect(parsed.episodes).toEqual([
      'https://a.example/1.m3u8',
      'https://a.example/2.mp4',
    ]);
    expect(parsed.titles).toEqual(['第1集', '第2集']);
  });

  test('calculateRelevanceScore ranks exact full-word match above partial match', () => {
    const base = {
      id: '1',
      poster: '',
      episodes: ['https://a.example/1.m3u8'],
      episodes_titles: ['1'],
      source: 's',
      source_name: 'S',
      year: '2025',
    };
    const exactScore = calculateRelevanceScore('死神来了', '死神来了', [
      { ...base, title: '死神来了：血脉诅咒' },
    ]);
    const partialScore = calculateRelevanceScore('死神来了', '死神', [
      { ...base, title: '无关影片' },
    ]);
    expect(exactScore).toBeGreaterThan(partialScore);
  });

  test('parseSpecialSourceDetailHtml extracts deduplicated ffzy m3u8 links and metadata', () => {
    const html = [
      '<h1>测试电影</h1>',
      '<div class="sketch"><p>剧情简介</p></div>',
      '<img src="https://img.example/cover.jpg" />',
      '<span>2026</span>',
      '$https://cdn.example/20260101/123_abc/index.m3u8(HD)',
      '$https://cdn.example/20260101/123_abc/index.m3u8',
    ].join('\n');

    const result = parseSpecialSourceDetailHtml(html, '99', {
      key: 'ffzy',
      name: '非凡',
      api: 'https://ffzy.example/api',
      detail: 'https://ffzy.example',
    });
    expect(result.title).toBe('测试电影');
    expect(result.desc).toBe('剧情简介');
    expect(result.poster).toBe('https://img.example/cover.jpg');
    expect(result.year).toBe('2026');
    expect(result.episodes).toEqual([
      'https://cdn.example/20260101/123_abc/index.m3u8',
    ]);
  });

  test('limitedSearch clamps invalid concurrency <= 0 to 1 instead of deadlocking', async () => {
    mockPolicy.mockResolvedValue({
      concurrency: 0,
    } as Awaited<ReturnType<typeof policy>>);
    const controller = new AbortController();
    const out = await limitedSearch(controller.signal, async () => 'ok');
    expect(out).toBe('ok');
  });
});
