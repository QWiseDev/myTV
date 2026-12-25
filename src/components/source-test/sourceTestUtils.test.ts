import type { ApiSite, SourceTestResult } from '@/lib/source-test';
import type { PlayTestStatus } from '@/hooks/usePlayTester';

import { computeSourceTestStats, sortApiSources } from './sourceTestUtils';

function makeSite(key: string, name: string, disabled = false): ApiSite {
  return { key, name, api: `https://${key}.example/api`, disabled };
}

function makeResult(
  source: string,
  patch: Partial<SourceTestResult> = {},
): SourceTestResult {
  return {
    source,
    sourceName: source,
    status: 'success',
    results: [],
    ...patch,
  };
}

describe('sourceTestUtils', () => {
  test('computeSourceTestStats splits enabled/disabled buckets and video stats', () => {
    const testResults = new Map<string, SourceTestResult>([
      ['a', makeResult('a', { status: 'success', disabled: false })],
      ['b', makeResult('b', { status: 'error', disabled: false })],
      ['c', makeResult('c', { status: 'timeout', disabled: true })],
      ['d', makeResult('d', { status: 'testing', disabled: true })],
      ['e', makeResult('e', { status: 'pending', disabled: false })],
    ]);
    const playTestStatuses = new Map<string, PlayTestStatus>([
      ['a', { status: 'success', autoTested: true }],
      ['b', { status: 'error', autoTested: false }],
      ['c', { status: 'idle', autoTested: false }],
    ]);

    expect(computeSourceTestStats(testResults, playTestStatuses)).toEqual({
      total: 5,
      success: 1,
      error: 1,
      timeout: 1,
      testing: 1,
      enabledTotal: 3,
      enabledSuccess: 1,
      enabledError: 1,
      enabledTimeout: 0,
      enabledTesting: 0,
      disabledTotal: 2,
      disabledSuccess: 0,
      disabledError: 0,
      disabledTimeout: 1,
      disabledTesting: 1,
      videoTested: 2,
      videoSuccess: 1,
      videoError: 1,
      autoTested: 1,
    });
  });

  test('sortApiSources handles onlyEnabled, default order, and all sort keys', () => {
    const sA = makeSite('a', 'Beta');
    const sB = makeSite('b', 'alpha');
    const sC = makeSite('c', 'Gamma', true);
    const sources = [sA, sB, sC];

    const testResults = new Map<string, SourceTestResult>([
      [
        'a',
        makeResult('a', {
          status: 'error',
          responseTime: 300,
          resultCount: 5,
          matchRate: 0.4,
        }),
      ],
      [
        'b',
        makeResult('b', {
          status: 'success',
          responseTime: 100,
          resultCount: 12,
          matchRate: 0.9,
        }),
      ],
      [
        'c',
        makeResult('c', {
          status: 'timeout',
          responseTime: Number.NaN,
          results: [
            {
              source: 'c',
              id: '1',
              title: 'x',
              poster: '',
              episodes: [],
              episodes_titles: [],
              source_name: 'c',
              year: '',
            },
          ],
        }),
      ],
    ]);
    const playTestStatuses = new Map<string, PlayTestStatus>([
      ['a', { status: 'error' }],
      ['b', { status: 'success' }],
    ]);

    // onlyEnabled + default 保留原始顺序
    expect(
      sortApiSources(sources, {
        onlyEnabled: true,
        sortKey: 'default',
        sortOrder: 'desc',
        testResults,
        playTestStatuses,
      }).map((s) => s.key),
    ).toEqual(['a', 'b']);

    // name asc
    expect(
      sortApiSources(sources, {
        onlyEnabled: false,
        sortKey: 'name',
        sortOrder: 'asc',
        testResults,
        playTestStatuses,
      }).map((s) => s.key),
    ).toEqual(['b', 'a', 'c']);

    // status asc: success(0) < timeout(2) < error(3)
    expect(
      sortApiSources(sources, {
        onlyEnabled: false,
        sortKey: 'status',
        sortOrder: 'asc',
        testResults,
        playTestStatuses,
      }).map((s) => s.key),
    ).toEqual(['b', 'c', 'a']);

    // responseTime asc: 100 < 300 < NaN
    expect(
      sortApiSources(sources, {
        onlyEnabled: false,
        sortKey: 'responseTime',
        sortOrder: 'asc',
        testResults,
        playTestStatuses,
      }).map((s) => s.key),
    ).toEqual(['b', 'a', 'c']);

    // resultCount desc: 12 > 5 > 1
    expect(
      sortApiSources(sources, {
        onlyEnabled: false,
        sortKey: 'resultCount',
        sortOrder: 'desc',
        testResults,
        playTestStatuses,
      }).map((s) => s.key),
    ).toEqual(['b', 'a', 'c']);

    // matchRate desc: 0.9 > 0.4 > -1
    expect(
      sortApiSources(sources, {
        onlyEnabled: false,
        sortKey: 'matchRate',
        sortOrder: 'desc',
        testResults,
        playTestStatuses,
      }).map((s) => s.key),
    ).toEqual(['b', 'a', 'c']);

    // playStatus asc: success(0) < error(2) < missing(5)
    expect(
      sortApiSources(sources, {
        onlyEnabled: false,
        sortKey: 'playStatus',
        sortOrder: 'asc',
        testResults,
        playTestStatuses,
      }).map((s) => s.key),
    ).toEqual(['b', 'a', 'c']);
  });
});
