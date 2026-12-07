'use client';

export const SEARCH_QUERY_CHANGE_EVENT = 'klmtv:search-query-change';

export interface SearchQueryChangeDetail {
  query: string;
}

/**
 * 统一搜索导航工具：
 * 当当前已经在 `/search` 页面时，改用 `window.history.pushState` + 页内事件，
 * 避免触发 Next.js `/search` 动态 SSR/RSC 整页往返；跨页场景仍走 `router.push`。
 */
export function navigateToSearchQuery(
  rawQuery: string,
  router: { push: (href: string) => void },
): 'in-page' | 'router' {
  const normalized = rawQuery.trim().replace(/\s+/g, ' ');
  const targetHref = normalized
    ? `/search?q=${encodeURIComponent(normalized)}`
    : '/search';

  if (typeof window !== 'undefined' && window.location.pathname === '/search') {
    const currentQuery = (
      new URLSearchParams(window.location.search).get('q') || ''
    )
      .trim()
      .replace(/\s+/g, ' ');

    if (currentQuery !== normalized) {
      window.history.pushState(window.history.state, '', targetHref);
    }
    window.dispatchEvent(
      new CustomEvent<SearchQueryChangeDetail>(SEARCH_QUERY_CHANGE_EVENT, {
        detail: { query: normalized },
      }),
    );
    return 'in-page';
  }

  router.push(targetHref);
  return 'router';
}
