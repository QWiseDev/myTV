import type { HeroBannerItem } from '@/lib/admin.types';

export interface BannerFormState {
  title: string;
  badgeLabel: string;
  year: string;
  rate: string;
  backdrop: string;
  poster: string;
  doubanId: string;
  overview: string;
  href: string;
}

export interface QuickSearchCandidate {
  title: string;
  poster: string;
  year: string;
  typeName: string;
  desc: string;
  doubanId?: number;
}

export const EMPTY_FORM: BannerFormState = {
  title: '',
  badgeLabel: '',
  year: '',
  rate: '',
  backdrop: '',
  poster: '',
  doubanId: '',
  overview: '',
  href: '',
};

export const QUICK_BADGES = [
  '精选推荐',
  '热播',
  '剧集',
  '电影',
  '综艺',
  '动漫',
];

export function itemToForm(item: HeroBannerItem): BannerFormState {
  return {
    title: item.title || '',
    badgeLabel: item.badgeLabel || '',
    year: item.year || '',
    rate: item.rate || '',
    backdrop: item.backdrop || '',
    poster: item.poster || '',
    doubanId: item.doubanId ? String(item.doubanId) : '',
    overview: item.overview || '',
    href: item.href || '',
  };
}

export function inferBadgeFromTypeName(typeName: string): string {
  if (/剧|连续剧/.test(typeName)) return '剧集';
  if (/综艺/.test(typeName)) return '综艺';
  if (/动漫|动画/.test(typeName)) return '动漫';
  if (/电影|片/.test(typeName)) return '电影';
  return typeName.slice(0, 8);
}

/** 计算每个启用条目的首页帧位（1-based） */
export function computeActiveBannerSlots(
  banners: HeroBannerItem[],
): Map<string, number> {
  const map = new Map<string, number>();
  let slot = 0;
  for (const item of banners) {
    if (item.disabled) continue;
    slot += 1;
    map.set(item.id, slot);
  }
  return map;
}

/** 清洗并去重快捷搜片候选结果 */
export function parseQuickSearchCandidates(
  results:
    | Array<{
        title?: string;
        poster?: string;
        year?: string;
        type_name?: string;
        desc?: string;
        douban_id?: number;
      }>
    | undefined,
  limit = 8,
): QuickSearchCandidate[] {
  const seen = new Set<string>();
  const candidates: QuickSearchCandidate[] = [];
  for (const item of results ?? []) {
    const title = item.title?.trim();
    if (!title) continue;
    const dedupeKey = `${title}::${item.year?.trim() || ''}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    candidates.push({
      title,
      poster: item.poster?.trim() || '',
      year:
        item.year && item.year !== 'unknown' ? String(item.year).trim() : '',
      typeName: item.type_name?.trim() || '',
      desc: (item.desc || '').replace(/<[^>]+>/g, '').trim(),
      doubanId:
        typeof item.douban_id === 'number' && item.douban_id > 0
          ? item.douban_id
          : undefined,
    });
    if (candidates.length >= limit) break;
  }
  return candidates;
}
