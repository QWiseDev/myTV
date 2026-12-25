import type { ToolExecutionTrace } from '@/lib/ai-agent/types';

import {
  collectMediaEnrichmentMap,
  extractSiteVideoCards,
  formatActorsLabel,
} from './chatTraceUtils';

function makeTrace(
  patch: Partial<ToolExecutionTrace> & Pick<ToolExecutionTrace, 'id' | 'name'>,
): ToolExecutionTrace {
  return {
    label: patch.name,
    args: {},
    status: 'success',
    ...patch,
  };
}

describe('chatTraceUtils', () => {
  test('formatActorsLabel splits delimiters and caps at 4 names', () => {
    expect(formatActorsLabel('甲，乙/丙、丁, 戊')).toBe('甲 / 乙 / 丙 / 丁');
    expect(formatActorsLabel('')).toBe('');
  });

  test('collectMediaEnrichmentMap merges fields non-destructively for the same title', () => {
    const map = collectMediaEnrichmentMap([
      makeTrace({
        id: '1',
        name: 'search_media_info',
        result: {
          douban: {
            title: '庆余年',
            rating: 8.1,
            actors: [{ name: '张若昀' }],
          },
        },
      }),
      makeTrace({
        id: '2',
        name: 'search_media_info',
        result: {
          tmdb: {
            title: '庆余年',
            rating: null,
            overview: '范闲的故事。',
          },
        },
      }),
    ]);

    expect(map.get('庆余年')).toEqual({
      rating: '8.1',
      actors: '张若昀',
      intro: '范闲的故事。',
    });
  });

  test('extractSiteVideoCards filters invalid paths, deduplicates, enriches, and caps at 6', () => {
    const results = [
      { title: '非法路径', playPath: 'javascript:alert(1)' },
      ...Array.from({ length: 7 }, (_, i) => ({
        title: i === 0 ? '庆余年' : `片名${i}`,
        playPath: `/play?id=${i}`,
        year: 'unknown',
      })),
      { title: '重复', playPath: '/play?id=0' },
    ];

    const cards = extractSiteVideoCards([
      makeTrace({
        id: 'm1',
        name: 'search_media_info',
        result: { douban: { title: '庆余年', rating: 8.5 } },
      }),
      makeTrace({
        id: 's1',
        name: 'search_site_videos',
        result: { results },
      }),
    ]);

    expect(cards).toHaveLength(6);
    expect(cards[0]).toMatchObject({
      title: '庆余年',
      rating: '8.5',
      year: undefined,
      playPath: '/play?id=0',
    });
  });
});
