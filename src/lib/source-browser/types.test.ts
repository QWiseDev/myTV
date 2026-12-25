import { parseCategoryRecord, uniqueSourceTargets } from './types';

describe('source-browser types & helpers', () => {
  test('parseCategoryRecord handles envelopes, legacy arrays, and invalid payloads', () => {
    expect(parseCategoryRecord(null)).toBeNull();
    expect(parseCategoryRecord({ data: 'bad', freshUntil: 100 })).toBeNull();

    expect(
      parseCategoryRecord({
        data: [{ type_id: 1, type_name: '电影' }],
        freshUntil: 999,
        consecutiveFailures: 2.9,
        skipProbeUntil: 5000,
      }),
    ).toEqual({
      categories: [{ type_id: 1, type_name: '电影' }],
      freshUntil: 999,
      consecutiveFailures: 2,
      skipProbeUntil: 5000,
    });

    const legacy = parseCategoryRecord([{ type_id: 2, type_name: '剧集' }]);
    expect(legacy?.categories).toEqual([{ type_id: 2, type_name: '剧集' }]);
    expect(legacy?.consecutiveFailures).toBe(0);
    expect(legacy?.skipProbeUntil).toBe(0);
  });

  test('uniqueSourceTargets deduplicates by key and filters empty api urls', () => {
    const result = uniqueSourceTargets([
      { source: { key: 'a', name: 'A', api: 'https://a.example' } },
      { source: { key: 'a', name: 'A-dup', api: 'https://a-dup.example' } },
      { source: { key: 'empty', name: 'Empty', api: '   ' } },
      { source: { key: 'b', name: 'B', api: 'https://b.example' } },
    ]);

    expect(Array.from(result.keys())).toEqual(['a', 'b']);
    expect(result.get('a')?.source.name).toBe('A');
  });
});
