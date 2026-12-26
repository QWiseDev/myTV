import type { SearchResult } from '@/lib/types';

import { resolveInitialSourceCandidates } from './sourceInitDiscovery';
import {
  buildSourceRouteSignature,
  mergeEnrichedSources,
} from './sourceInitHelpers';

function makeSource(
  source: string,
  id: string,
  episodes: string[] = [`https://${source}.example/1.m3u8`],
): SearchResult {
  return {
    source,
    id,
    title: `${source}-${id}`,
    poster: '',
    episodes,
    episodes_titles: episodes.map((_, i) => `第${i + 1}集`),
    source_name: source,
    year: '2026',
  };
}

describe('sourceInitHelpers & sourceInitDiscovery', () => {
  test('buildSourceRouteSignature distinguishes route parameters cleanly', () => {
    const base = {
      currentSource: 'a',
      currentId: '1',
      videoTitle: '片名',
      searchTitle: '片名',
      searchType: 'tv',
    };
    expect(buildSourceRouteSignature(base)).toBe(
      buildSourceRouteSignature({ ...base }),
    );
    expect(buildSourceRouteSignature(base)).not.toBe(
      buildSourceRouteSignature({ ...base, currentId: '2' }),
    );
  });

  test('mergeEnrichedSources preserves order for existing multi-source list and prepends currentDetail for first enrich', () => {
    const cur = makeSource('b', '2');
    const otherA = makeSource('a', '1');
    const otherC = makeSource('dyttzyapi.com', '3');

    // 首次补齐（existing 仅 1 项）：优先源紧跟 currentDetail 之后
    const first = mergeEnrichedSources([cur], cur, [otherA, otherC, cur]);
    expect(first?.map((s) => s.source)).toEqual(['b', 'dyttzyapi.com', 'a']);

    // 已有完整多源列表：保持 existing 既有顺序
    const existing = [otherA, cur];
    const merged = mergeEnrichedSources(existing, cur, [otherC, cur]);
    expect(merged?.map((s) => s.source)).toEqual(['a', 'b', 'dyttzyapi.com']);

    // 无新增他源时返回 null
    expect(mergeEnrichedSources([cur], cur, [cur])).toBeNull();
  });

  test('resolveInitialSourceCandidates falls through detail -> search -> fallback', async () => {
    const fallback = makeSource('fb', '9');
    const fetchDetail = jest
      .fn()
      // 显式 source/id 无可播集数
      .mockResolvedValueOnce([makeSource('bad', '1', [])])
      // 兜底源直连
      .mockResolvedValueOnce([fallback]);
    const fetchSources = jest.fn().mockResolvedValueOnce([]);
    const warn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    try {
      const explicitFallback = await resolveInitialSourceCandidates({
        hasExplicitSource: true,
        currentSource: 'bad',
        currentId: '1',
        fallbackSource: 'fb',
        fallbackId: '9',
        searchQuery: '片名',
        handoff: null,
        isActive: () => true,
        setSourceSearchLoading: jest.fn(),
        fetchDetail,
        fetchSources,
      });
      expect(explicitFallback.ignoreProvidedSource).toBe(true);
      expect(explicitFallback.sourcesInfo).toEqual([]);

      // 无显式源且搜索无结果时，命中 fallbackSource/fallbackId
      fetchSources.mockResolvedValueOnce([]);
      const implicitFallback = await resolveInitialSourceCandidates({
        hasExplicitSource: false,
        currentSource: '',
        currentId: '',
        fallbackSource: 'fb',
        fallbackId: '9',
        searchQuery: '片名',
        handoff: null,
        isActive: () => true,
        setSourceSearchLoading: jest.fn(),
        fetchDetail,
        fetchSources,
      });
      expect(implicitFallback.usedFallbackDetail).toBe(true);
      expect(implicitFallback.sourcesInfo).toEqual([fallback]);
    } finally {
      warn.mockRestore();
    }
  });
});
