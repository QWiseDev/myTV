'use client';

import { cachedGet } from '@/lib/api-cache.client';
import { normalizeSearchYear } from '@/lib/search-match';

import { preloadPlayerModules } from '@/app/play/utils/artplayerLoader';
import { generateSearchVariants } from '@/app/play/utils/helpers';

type NetworkNavigator = Navigator & {
  connection?: {
    saveData?: boolean;
  };
};

function parsePlaySearchParams(urlOrSearch: string): URLSearchParams | null {
  const trimmed = urlOrSearch.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('?')) {
    return new URLSearchParams(trimmed.slice(1));
  }
  if (trimmed.startsWith('/play?')) {
    return new URLSearchParams(trimmed.slice('/play?'.length));
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.pathname === '/play') {
        return parsed.searchParams;
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 点击进入 /play 或挂载 PlayLoading 时，与 Next.js RSC 导航并行预热：
 * 1. 预加载 Artplayer / 弹幕插件 / hls.js 运行时分包；
 * 2. 抢跑发起与 useSourceInitialization 完全同键的 /api/detail 或 /api/search 请求，
 *    借助 api-cache.client.ts 的 pendingRequests 去重，消除「先等 RSC 再发接口」的串行瀑布。
 */
export function prefetchPlayTarget(urlOrSearch: string): void {
  if (typeof window === 'undefined') return;

  const nav = navigator as NetworkNavigator;
  if (nav.connection?.saveData) return;

  const params = parsePlaySearchParams(urlOrSearch);
  if (!params) return;

  preloadPlayerModules();

  if (typeof fetch !== 'function') return;

  const source = (params.get('source') || '').trim();
  const id = (params.get('id') || '').trim();

  if (source && id) {
    // 键顺序须与 useSourceInitialization.fetchSourceDetail 完全一致以命中去重
    void cachedGet('/api/detail', { source, id }).catch(() => undefined);
    return;
  }

  const title = (params.get('title') || '').trim();
  const searchTitle = (params.get('stitle') || '').trim();
  const query = (searchTitle || title).trim();
  if (!query) return;

  const [firstVariant] = generateSearchVariants(query);
  if (!firstVariant) return;

  const referenceTitle = (title || searchTitle || query).trim();
  const effectiveYear = normalizeSearchYear(params.get('year') || '');
  const searchType = (params.get('stype') || '').trim();

  // 键顺序须与 searchSourcesByTitle + useSourceInitialization.fetchSourcesData 完全一致
  const searchParams: Record<string, string> = {
    q: firstVariant,
    mode: 'exact',
    title: referenceTitle,
  };
  if (effectiveYear) {
    searchParams.year = effectiveYear;
  }
  if (searchType) {
    searchParams.type = searchType;
  }

  void cachedGet('/api/search', searchParams).catch(() => undefined);
}
