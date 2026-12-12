import { makeMediaGroupKey } from './search-match';

export interface SourceSiteItem {
  key: string;
  name: string;
  api: string;
}

export interface SourceCategoryItem {
  type_id: string | number;
  type_name: string;
}

export interface SourceVideoItem {
  id: string;
  title: string;
  poster: string;
  year: string;
  type_name: string;
  remarks: string;
  /** 上游 vod_time（更新时间），用于「最新更新」排序；缓存旧数据可能缺省 */
  updatedAt?: string;
  /** 聚合条目来源源 key（访客首页跨源合并时标注），goPlay 直达播放用 */
  sourceKey?: string;
  /** 聚合条目来源源名称（卡片来源角标展示） */
  sourceName?: string;
  /** cron 预热确认的 Banner 16:9 横图（TMDB 或豆瓣剧照） */
  heroBackdrop?: string;
  /** cron 预热附带的简介/类型/主演 */
  heroOverview?: string;
  heroGenres?: string[];
  heroCast?: string[];
}

export interface SourceVideoListMeta {
  page: number;
  pagecount: number;
  total: number;
  limit: number;
}

export interface SourceVideoListResult {
  items: SourceVideoItem[];
  meta: SourceVideoListMeta;
}

/** 访客首页分类分区行：单个分类的最新若干条 */
export interface GuestHomeCategoryRow {
  typeId: string;
  typeName: string;
  items: SourceVideoItem[];
}

export interface GuestHomeInitialData {
  /** 全部可用访客源（按配置优先级序） */
  sources: SourceSiteItem[];
  /** SSR 直出的聚合分类行；缺失时由客户端拉 /api/guest-home/rows 补齐 */
  categoryRows?: GuestHomeCategoryRow[];
}

export const ADULT_DEFAULT_CATEGORY_NAME = 'AI短剧';

/**
 * 依据服务端缓存的「下次刷新时间」生成浏览器缓存头（提前 1 分钟过期）：
 * 浏览器在 max-age 内直接复用本地缓存，不再重复请求服务器。
 * freshUntil 缺失或已过期时返回 no-store，避免把空/过期数据缓存住。
 */
export function computeBrowserCacheControl(
  freshUntil: number,
  visibility: 'public' | 'private',
): string {
  if (!freshUntil || freshUntil <= Date.now()) {
    return 'no-store';
  }
  const maxAge = Math.max(0, Math.floor((freshUntil - Date.now()) / 1000) - 60);
  if (maxAge <= 0) {
    return 'no-store';
  }
  return `${visibility}, max-age=${maxAge}`;
}

/** 选择默认分类：黄果模块优先命中「AI短剧」，否则回退首项 */
export function pickDefaultSourceCategory(
  categories: SourceCategoryItem[],
  isAdultModule: boolean,
): SourceCategoryItem | undefined {
  if (categories.length === 0) return undefined;
  if (isAdultModule) {
    const preferred = categories.find(
      (c) => c.type_name === ADULT_DEFAULT_CATEGORY_NAME,
    );
    if (preferred) return preferred;
  }
  return categories[0];
}

/** 访客首页分区行的分类挑选关键词（按优先级逐组命中，均不含则顺序兜底） */
const GUEST_HOME_ROW_KEYWORDS: string[][] = [
  ['电影'],
  ['剧集', '电视剧', '连续剧'],
  ['综艺'],
  ['动漫', '动画'],
  ['短剧'],
  ['纪录片'],
];

/**
 * 为访客首页挑选分区行分类：优先按关键词命中（电影/剧集/综艺/动漫/短剧/纪录片），
 * 命中不足时按原顺序兜底补齐到 maxRows 个。
 */
export function pickGuestHomeRowCategories(
  categories: SourceCategoryItem[],
  maxRows = 5,
): SourceCategoryItem[] {
  const picked: SourceCategoryItem[] = [];
  const used = new Set<number>();
  for (const keywords of GUEST_HOME_ROW_KEYWORDS) {
    if (picked.length >= maxRows) break;
    // 先精确同名（避免「电影」被「动漫电影」抢先），再退回子串包含
    const exact = categories.findIndex(
      (c, i) => !used.has(i) && keywords.some((kw) => c.type_name === kw),
    );
    const contains = categories.findIndex(
      (c, i) => !used.has(i) && keywords.some((kw) => c.type_name.includes(kw)),
    );
    const chosen = exact >= 0 ? exact : contains;
    if (chosen >= 0) {
      used.add(chosen);
      picked.push(categories[chosen]);
    }
  }
  for (let i = 0; picked.length < maxRows && i < categories.length; i += 1) {
    if (!used.has(i)) {
      used.add(i);
      picked.push(categories[i]);
    }
  }
  return picked;
}

/**
 * 访客首页分区组定义（按优先级排列）：每组的词序列表即「主分类 → 常用子分类」候选序，
 * 组名固定取首个关键词（如「电影」组即使实际命中动作片子分类，行标题仍显示「电影」）。
 */
const GUEST_HOME_ROW_GROUP_KEYWORDS: string[][] = [
  ['电影', '动作片', '喜剧片', '爱情片', '科幻片', '剧情片'],
  [
    '连续剧',
    '电视剧',
    '剧集',
    '国产剧',
    '香港剧',
    '韩国剧',
    '欧美剧',
    '海外剧',
  ],
  ['综艺', '大陆综艺', '港台综艺', '日韩综艺', '欧美综艺'],
  ['动漫', '动画', '国产动漫', '日韩动漫', '欧美动漫', '港台动漫', '动漫电影'],
  ['短剧', 'AI漫剧', 'AI短剧'],
  ['纪录片', '记录片'],
];

/** 每组候选分类上限：主分类是空壳时由同组子分类替补 */
const GUEST_HOME_ROW_GROUP_CANDIDATE_LIMIT = 3;

/** 分区组候选：组名 + 组内按优先级排列的候选分类（首个为组代表） */
export interface GuestHomeRowCategoryGroup {
  typeName: string;
  candidates: SourceCategoryItem[];
}

/**
 * 为访客首页挑选分区组：按组定义逐组收集候选（先精确同名、再子串包含，词序即优先级），
 * 同一分类只进一个组；命中不足的组跳过，不按原顺序兜底填充。
 */
export function pickGuestHomeRowCategoryGroups(
  categories: SourceCategoryItem[],
  maxGroups = 5,
): GuestHomeRowCategoryGroup[] {
  const used = new Set<number>();
  const groups: GuestHomeRowCategoryGroup[] = [];
  for (const keywords of GUEST_HOME_ROW_GROUP_KEYWORDS) {
    if (groups.length >= maxGroups) break;
    const candidates: SourceCategoryItem[] = [];
    for (const match of ['exact', 'contains'] as const) {
      for (const keyword of keywords) {
        for (let i = 0; i < categories.length; i += 1) {
          if (used.has(i)) continue;
          const name = categories[i].type_name;
          const hit =
            match === 'exact' ? name === keyword : name.includes(keyword);
          if (hit) {
            used.add(i);
            candidates.push(categories[i]);
            if (candidates.length >= GUEST_HOME_ROW_GROUP_CANDIDATE_LIMIT) {
              break;
            }
          }
        }
        if (candidates.length >= GUEST_HOME_ROW_GROUP_CANDIDATE_LIMIT) break;
      }
      if (candidates.length >= GUEST_HOME_ROW_GROUP_CANDIDATE_LIMIT) break;
    }
    if (candidates.length > 0) {
      groups.push({ typeName: keywords[0], candidates });
    }
  }
  return groups;
}

/**
 * 跨源合并多个已排序的条目列表（访客首页聚合行）：
 * 按「标题+年份」去重——updatedAt 较新者胜出；缺 updatedAt 的条目按源优先级保留先出现的，
 * 有 updatedAt 的可覆盖缺省条目，反之不可。合并后按最新更新降序裁剪到 limit。
 * 调用方需先为各源条目标注 sourceKey/sourceName。
 */
export function mergeSourceVideoItemsByLatest(
  groups: SourceVideoItem[][],
  limit = 10,
): SourceVideoItem[] {
  const best = new Map<string, SourceVideoItem>();
  for (const items of groups) {
    for (const item of items) {
      const key = makeMediaGroupKey(item.title, item.year);
      const existing = best.get(key);
      if (!existing) {
        best.set(key, item);
        continue;
      }
      // 新条目无更新时间时不覆盖任何已有条目（保持源优先级序）
      if (!item.updatedAt) continue;
      if (!existing.updatedAt || item.updatedAt > existing.updatedAt) {
        best.set(key, item);
      }
    }
  }
  return sortSourceVideoItemsByLatest(Array.from(best.values())).slice(
    0,
    limit,
  );
}

/**
 * 按 updatedAt（上游 vod_time）降序排列「最新更新」；
 * 缺失或无法解析时间的条目按上游原顺序排在末尾，全量缺失时保持上游默认序。
 */
export function sortSourceVideoItemsByLatest(
  items: SourceVideoItem[],
): SourceVideoItem[] {
  if (!items.some((item) => item.updatedAt)) return items;
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const at = a.item.updatedAt ? Date.parse(a.item.updatedAt) : NaN;
      const bt = b.item.updatedAt ? Date.parse(b.item.updatedAt) : NaN;
      if (!Number.isNaN(at) && !Number.isNaN(bt)) return bt - at;
      if (!Number.isNaN(at)) return -1;
      if (!Number.isNaN(bt)) return 1;
      return a.index - b.index;
    })
    .map(({ item }) => item);
}

type GuestHeroBucket = 'tv' | 'variety' | 'movie' | 'other';

export interface GuestHeroCandidate {
  item: SourceVideoItem;
  rowTypeName: string;
}

export interface SelectGuestHeroCandidatesOptions {
  limit?: number;
  prioritizeBackdrop?: boolean;
  excludeTitles?: ReadonlySet<string>;
  isExcludedItem?: (item: SourceVideoItem) => boolean;
}

/**
 * 访客首页 Banner 交错配比（8 帧主槽位 = 3 连续剧 + 3 综艺 + 2 电影；
 * 预热 12 槽位额外覆盖 1 剧集 + 1 综艺 + 2 动漫/短剧等兜底），保证剧集与综艺占主力、电影最多 2 帧。
 */
const GUEST_HERO_BUCKET_PATTERN: readonly GuestHeroBucket[] = [
  'tv',
  'variety',
  'tv',
  'movie',
  'variety',
  'tv',
  'variety',
  'movie',
  'tv',
  'variety',
  'other',
  'other',
];

const GUEST_HERO_BACKFILL_ORDER: readonly GuestHeroBucket[] = [
  'tv',
  'variety',
  'other',
  'movie',
];

function classifyGuestHeroBucket(typeName: string): GuestHeroBucket {
  if (/连续剧|剧集|电视/.test(typeName)) return 'tv';
  if (/综艺/.test(typeName)) return 'variety';
  if (/电影/.test(typeName)) return 'movie';
  return 'other';
}

/**
 * 从访客首页聚合分类行按「剧集 + 综艺为主、热门电影 1~2 部」的配比挑选 Banner 候选：
 * - 正确识别聚合组名「连续剧」；
 * - 客户端可开启 prioritizeBackdrop，在每个品类桶内优先排已预热清晰 16:9 横图的条目；
 * - 任一品类不足时按 tv → variety → other → movie 顺序平滑补足，避免空窗。
 */
export function selectGuestHeroCandidates(
  rows: GuestHomeCategoryRow[],
  options: SelectGuestHeroCandidatesOptions = {},
): GuestHeroCandidate[] {
  const {
    limit = 12,
    prioritizeBackdrop = false,
    excludeTitles,
    isExcludedItem,
  } = options;
  if (rows.length === 0 || limit <= 0) return [];

  const buckets: Record<GuestHeroBucket, GuestHeroCandidate[]> = {
    tv: [],
    variety: [],
    movie: [],
    other: [],
  };

  for (const row of rows) {
    const bucket = classifyGuestHeroBucket(row.typeName);
    for (const item of row.items) {
      const title = item.title?.trim();
      if (!title || !item.poster) continue;
      if (excludeTitles?.has(title)) continue;
      if (isExcludedItem?.(item)) continue;
      buckets[bucket].push({ item, rowTypeName: row.typeName });
    }
  }

  if (prioritizeBackdrop) {
    for (const bucketKey of GUEST_HERO_BACKFILL_ORDER) {
      const list = buckets[bucketKey];
      const withBackdrop = list.filter((c) => Boolean(c.item.heroBackdrop));
      const withoutBackdrop = list.filter((c) => !c.item.heroBackdrop);
      buckets[bucketKey] = [...withBackdrop, ...withoutBackdrop];
    }
  }

  const cursors: Record<GuestHeroBucket, number> = {
    tv: 0,
    variety: 0,
    movie: 0,
    other: 0,
  };
  const seenTitles = new Set<string>(excludeTitles);
  const picked: GuestHeroCandidate[] = [];

  const takeNextFrom = (bucket: GuestHeroBucket): boolean => {
    const list = buckets[bucket];
    while (cursors[bucket] < list.length) {
      const candidate = list[cursors[bucket]];
      cursors[bucket] += 1;
      const title = candidate.item.title.trim();
      if (seenTitles.has(title)) continue;
      seenTitles.add(title);
      picked.push(candidate);
      return true;
    }
    return false;
  };

  for (const bucket of GUEST_HERO_BUCKET_PATTERN) {
    if (picked.length >= limit) break;
    takeNextFrom(bucket);
  }

  for (const bucket of GUEST_HERO_BACKFILL_ORDER) {
    while (picked.length < limit) {
      if (!takeNextFrom(bucket)) break;
    }
    if (picked.length >= limit) break;
  }

  return picked;
}
