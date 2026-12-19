import { getAvailableApiSites } from '@/lib/config';
import { SearchResult } from '@/lib/types';

import { readDetail } from './detail-cache.server';
import { searchFromApi } from './downstream';

interface FetchVideoDetailOptions {
  source: string;
  id: string;
  fallbackTitle?: string;
  username?: string;
}

export async function fetchVideoDetail({
  source,
  id,
  fallbackTitle,
  username,
}: FetchVideoDetailOptions): Promise<SearchResult> {
  const site = (await getAvailableApiSites(username)).find(
    (item) => item.key === source,
  );
  if (!site) throw new Error('无效的API来源');
  try {
    return (await readDetail(site, id)).data;
  } catch (error) {
    if (!fallbackTitle) throw error;
    const match = (await searchFromApi(site, fallbackTitle.trim())).find(
      (item) => item.source === source && String(item.id) === id,
    );
    if (!match) throw error;
    return match;
  }
}
