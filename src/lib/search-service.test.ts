const mockReadAllCachedSourceCategories = jest.fn();

jest.mock('@/lib/db', () => ({
  db: {},
}));

jest.mock('@/lib/source-browser.server', () => ({
  readAllCachedSourceCategories: (...args: unknown[]) =>
    mockReadAllCachedSourceCategories(...args),
}));

import {
  filterSearchResults,
  MAX_SEARCH_QUERY_LENGTH,
  normalizeSearchQuery,
  prioritizeSearchSites,
  scoreSearchSite,
} from './search-service';
import type { SearchResult } from './types';

function makeResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    id: '1',
    title: '测试影片',
    poster: '',
    episodes: ['https://cdn.example/1.m3u8'],
    episodes_titles: ['第1集'],
    source: 'src-a',
    source_name: '源A',
    year: '2026',
    type_name: '剧情',
    ...overrides,
  };
}

describe('search-service 纯逻辑工具', () => {
  test('normalizeSearchQuery 清理空白并截断超长关键词', () => {
    expect(normalizeSearchQuery(null)).toBe('');
    expect(normalizeSearchQuery('   ')).toBe('');
    expect(normalizeSearchQuery('  后会友期  ')).toBe('后会友期');
    const longQuery = 'a'.repeat(MAX_SEARCH_QUERY_LENGTH + 50);
    expect(normalizeSearchQuery(longQuery)).toHaveLength(
      MAX_SEARCH_QUERY_LENGTH,
    );
  });

  test('filterSearchResults 按分组过滤黄词或打 adult 标记', () => {
    const items = [
      makeResult({ id: '1', type_name: '剧情' }),
      makeResult({ id: '2', type_name: '伦理片' }),
    ];

    // 常规搜索默认过滤黄词
    const regular = filterSearchResults(items, {
      isAdultSearch: false,
      disableYellowFilter: false,
    });
    expect(regular.map((i) => i.id)).toEqual(['1']);

    // 关闭过滤时全部保留
    const unfiltered = filterSearchResults(items, {
      isAdultSearch: false,
      disableYellowFilter: true,
    });
    expect(unfiltered.map((i) => i.id)).toEqual(['1', '2']);

    // 成人搜索不过滤且统一打 adult: true
    const adult = filterSearchResults(items, {
      isAdultSearch: true,
      disableYellowFilter: false,
    });
    expect(adult.map((i) => ({ id: i.id, adult: i.adult }))).toEqual([
      { id: '1', adult: true },
      { id: '2', adult: true },
    ]);
  });

  test('scoreSearchSite 为分类核验通过的优质源加权，为无效/冷却/熔断源降权', () => {
    const now = 1_760_000_000_000;
    const healthy = {
      state: 'closed' as const,
      consecutiveFailures: 0,
      ewmaLatencyMs: null,
    };

    const verifiedScore = scoreSearchSite(
      { key: 'good', name: '优质源' },
      {
        categoryRecord: {
          categories: [{ type_id: 1, type_name: '电影' }],
          freshUntil: now + 3600_000,
          consecutiveFailures: 0,
          skipProbeUntil: 0,
        },
        health: healthy,
        now,
      },
    );
    const neutralScore = scoreSearchSite(
      { key: 'unknown', name: '未探测源' },
      { health: healthy, now },
    );
    const invalidScore = scoreSearchSite(
      { key: 'invalid', name: '无效源' },
      {
        categoryRecord: {
          categories: [],
          freshUntil: now + 3600_000,
          consecutiveFailures: 1,
          skipProbeUntil: 0,
        },
        health: healthy,
        now,
      },
    );
    const cooldownScore = scoreSearchSite(
      { key: 'dead', name: '冷却源' },
      {
        categoryRecord: {
          categories: [],
          freshUntil: now + 86400_000,
          consecutiveFailures: 3,
          skipProbeUntil: now + 86400_000,
        },
        health: healthy,
        now,
      },
    );
    const benchedScore = scoreSearchSite(
      { key: 'benched', name: '熔断源' },
      {
        categoryRecord: {
          categories: [{ type_id: 1, type_name: '电影' }],
          freshUntil: now + 3600_000,
          consecutiveFailures: 0,
          skipProbeUntil: 0,
        },
        health: { state: 'open', consecutiveFailures: 2, ewmaLatencyMs: null },
        now,
      },
    );

    expect(verifiedScore).toBeGreaterThan(neutralScore);
    expect(neutralScore).toBeGreaterThan(invalidScore);
    expect(invalidScore).toBeGreaterThan(cooldownScore);
    expect(cooldownScore).toBeGreaterThan(benchedScore);
  });

  test('prioritizeSearchSites 优先排布分类核验通过的优质源，同分保持原顺序', async () => {
    const now = Date.now();
    mockReadAllCachedSourceCategories.mockReset().mockResolvedValue(
      new Map([
        [
          'cooldown-src',
          {
            categories: [],
            freshUntil: now + 86400_000,
            consecutiveFailures: 3,
            skipProbeUntil: now + 86400_000,
          },
        ],
        [
          'invalid-src',
          {
            categories: [],
            freshUntil: now + 3600_000,
            consecutiveFailures: 1,
            skipProbeUntil: 0,
          },
        ],
        [
          'verified-a',
          {
            categories: [{ type_id: 1, type_name: '电影' }],
            freshUntil: now + 3600_000,
            consecutiveFailures: 0,
            skipProbeUntil: 0,
          },
        ],
        [
          'verified-b',
          {
            categories: [{ type_id: 2, type_name: '剧集' }],
            freshUntil: now + 3600_000,
            consecutiveFailures: 0,
            skipProbeUntil: 0,
          },
        ],
      ]),
    );

    const ordered = await prioritizeSearchSites([
      { key: 'cooldown-src', name: '冷却源' },
      { key: 'neutral-src', name: '中性源' },
      { key: 'invalid-src', name: '无效源' },
      { key: 'verified-a', name: '优质源A' },
      { key: 'verified-b', name: '优质源B' },
    ]);

    expect(ordered.map((s) => s.key)).toEqual([
      'verified-a',
      'verified-b',
      'neutral-src',
      'invalid-src',
      'cooldown-src',
    ]);
  });
});
