import type { ApiSite, SourceTestResult } from '@/lib/source-test';
import type { PlayTestStatus } from '@/hooks/usePlayTester';

export type SortKey =
  | 'status'
  | 'responseTime'
  | 'resultCount'
  | 'matchRate'
  | 'playStatus'
  | 'name'
  | 'default';

export type SortOrder = 'asc' | 'desc';

export interface SourceTestStats {
  total: number;
  success: number;
  error: number;
  timeout: number;
  testing: number;
  enabledTotal: number;
  enabledSuccess: number;
  enabledError: number;
  enabledTimeout: number;
  enabledTesting: number;
  disabledTotal: number;
  disabledSuccess: number;
  disabledError: number;
  disabledTimeout: number;
  disabledTesting: number;
  videoTested: number;
  videoSuccess: number;
  videoError: number;
  autoTested: number;
}

export function computeSourceTestStats(
  testResults: Map<string, SourceTestResult>,
  playTestStatuses: Map<string, PlayTestStatus>,
): SourceTestStats {
  const results = Array.from(testResults.values());
  const enabledTotals = {
    total: 0,
    success: 0,
    error: 0,
    timeout: 0,
    testing: 0,
  };
  const disabledTotals = {
    total: 0,
    success: 0,
    error: 0,
    timeout: 0,
    testing: 0,
  };

  for (const r of results) {
    const bucket = r.disabled ? disabledTotals : enabledTotals;
    bucket.total++;
    if (
      r.status === 'success' ||
      r.status === 'error' ||
      r.status === 'timeout' ||
      r.status === 'testing'
    ) {
      bucket[r.status]++;
    }
  }

  let videoTested = 0;
  let videoSuccess = 0;
  let videoError = 0;
  let autoTested = 0;
  for (const p of Array.from(playTestStatuses.values())) {
    if (p.status !== 'idle') videoTested++;
    if (p.status === 'success') videoSuccess++;
    if (p.status === 'error') videoError++;
    if (p.autoTested) autoTested++;
  }

  return {
    total: results.length,
    success: enabledTotals.success + disabledTotals.success,
    error: enabledTotals.error + disabledTotals.error,
    timeout: enabledTotals.timeout + disabledTotals.timeout,
    testing: enabledTotals.testing + disabledTotals.testing,
    enabledTotal: enabledTotals.total,
    enabledSuccess: enabledTotals.success,
    enabledError: enabledTotals.error,
    enabledTimeout: enabledTotals.timeout,
    enabledTesting: enabledTotals.testing,
    disabledTotal: disabledTotals.total,
    disabledSuccess: disabledTotals.success,
    disabledError: disabledTotals.error,
    disabledTimeout: disabledTotals.timeout,
    disabledTesting: disabledTotals.testing,
    videoTested,
    videoSuccess,
    videoError,
    autoTested,
  };
}

function statusWeight(s?: SourceTestResult): number {
  if (!s) return 4;
  switch (s.status) {
    case 'success':
      return 0;
    case 'testing':
      return 1;
    case 'timeout':
      return 2;
    case 'error':
      return 3;
    case 'pending':
    default:
      return 4;
  }
}

function playStatusWeight(
  sourceKey: string,
  playTestStatuses: Map<string, PlayTestStatus>,
): number {
  const playStatus = playTestStatuses.get(sourceKey);
  if (!playStatus) return 5;
  switch (playStatus.status) {
    case 'success':
      return 0;
    case 'testing':
      return 1;
    case 'error':
      return 2;
    case 'idle':
    default:
      return 5;
  }
}

export function sortApiSources(
  sources: ApiSite[],
  options: {
    onlyEnabled: boolean;
    sortKey: SortKey;
    sortOrder: SortOrder;
    testResults: Map<string, SourceTestResult>;
    playTestStatuses: Map<string, PlayTestStatus>;
  },
): ApiSite[] {
  const { onlyEnabled, sortKey, sortOrder, testResults, playTestStatuses } =
    options;
  const scope = onlyEnabled ? sources.filter((s) => !s.disabled) : sources;

  if (sortKey === 'default') {
    return scope;
  }

  const metric = (src: ApiSite) => {
    const r = testResults.get(src.key);
    switch (sortKey) {
      case 'status':
        return statusWeight(r);
      case 'responseTime':
        return r?.responseTime ?? Number.POSITIVE_INFINITY;
      case 'resultCount': {
        const resultCount = r?.resultCount;
        return typeof resultCount === 'number'
          ? resultCount
          : r?.results?.length || 0;
      }
      case 'matchRate': {
        const matchRate = r?.matchRate;
        return typeof matchRate === 'number' ? matchRate : -1;
      }
      case 'playStatus':
        return playStatusWeight(src.key, playTestStatuses);
      case 'name':
        return src.name.toLowerCase();
      default:
        return 0;
    }
  };

  const arr = [...scope];
  arr.sort((a, b) => {
    const va = metric(a);
    const vb = metric(b);
    let cmp: number;
    if (sortKey === 'name') {
      cmp = String(va).localeCompare(String(vb));
    } else {
      const na = Number(va);
      const nb = Number(vb);
      if (Number.isNaN(na) && Number.isNaN(nb)) cmp = 0;
      else if (Number.isNaN(na)) cmp = 1;
      else if (Number.isNaN(nb)) cmp = -1;
      else cmp = na === nb ? 0 : na < nb ? -1 : 1;
    }
    return sortOrder === 'desc' ? -cmp : cmp;
  });
  return arr;
}
