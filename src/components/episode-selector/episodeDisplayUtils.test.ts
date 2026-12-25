import {
  buildEpisodePageLabels,
  buildPageEpisodes,
  computeEpisodeGridLayout,
  estimateTextWidth,
  formatEpisodeDisplayTexts,
} from './episodeDisplayUtils';

describe('episodeDisplayUtils', () => {
  test('estimateTextWidth weights full-width and half-width characters', () => {
    expect(estimateTextWidth('12')).toBeCloseTo(1.2);
    expect(estimateTextWidth('中文')).toBeCloseTo(2);
    expect(estimateTextWidth('第1集')).toBeCloseTo(2.6);
  });

  test('formatEpisodeDisplayTexts extracts numbers and falls back cleanly', () => {
    expect(
      formatEpisodeDisplayTexts(['第01集', '第12话', '特别篇：番外', ''], 4),
    ).toEqual(['01', '12', '特别篇：番外', '4']);
    expect(formatEpisodeDisplayTexts(undefined, 2)).toEqual(['1', '2']);
  });

  test('computeEpisodeGridLayout picks columns and rowHeight from max width', () => {
    expect(computeEpisodeGridLayout(['1', '12', '100'])).toEqual({
      gridColumns: 5,
      isLongTitle: false,
      rowHeight: 72,
    });
    expect(computeEpisodeGridLayout(['特别篇1'])).toEqual({
      gridColumns: 4,
      isLongTitle: true,
      rowHeight: 72,
    });
    expect(computeEpisodeGridLayout(['这是一段非常长的剧集标题'])).toEqual({
      gridColumns: 1,
      isLongTitle: true,
      rowHeight: 56,
    });
  });

  test('buildEpisodePageLabels supports ascending and descending order', () => {
    expect(buildEpisodePageLabels(3, 50, 120, false)).toEqual([
      '1-50',
      '51-100',
      '101-120',
    ]);
    expect(buildEpisodePageLabels(3, 50, 120, true)).toEqual([
      '120-101',
      '100-51',
      '50-1',
    ]);
  });

  test('buildPageEpisodes returns 1-based page numbers in requested order', () => {
    expect(buildPageEpisodes(1, 5, 8, false)).toEqual([6, 7, 8]);
    expect(buildPageEpisodes(1, 5, 8, true)).toEqual([8, 7, 6]);
    expect(buildPageEpisodes(5, 5, 8, false)).toEqual([]);
  });
});
