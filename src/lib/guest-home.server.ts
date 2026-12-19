import { db } from '@/lib/db';
import { dedupeInFlight } from '@/lib/dedupe-in-flight';
import { getGuestSources } from '@/lib/guest-source';
import { resolveHeroInfoByTitle } from '@/lib/hero-info.server';
import { retainBackgroundTask } from '@/lib/request-scope';
import {
  fetchSourceVideoList,
  getBrowsableCategories,
} from '@/lib/source-browser.server';
import {
  type GuestHomeCategoryRow,
  type GuestHomeInitialData,
  mergeSourceVideoItemsByLatest,
  pickGuestHomeRowCategoryGroups,
  selectGuestHeroCandidates,
  sortSourceVideoItemsByLatest,
  type SourceCategoryItem,
  type SourceSiteItem,
  type SourceVideoItem,
} from '@/lib/source-browser-shared';

import { readPublished } from './cache-pool.server';
import {
  cacheSeconds,
  canCompute,
  digest,
  managed,
  policy,
} from './deployment.server';

/**
 * 访客首页 SSR 预取软超时（毫秒）：
 * 超时不阻断 HTML 返回，聚合缓存未就绪时由客户端拉 /api/guest-home/rows 补齐。
 * 线上同机房下聚合缓存毫秒级命中可全量直出；慢链路（跨机隧道）放宽预算换取首屏直出。
 */
const GUEST_HOME_SSR_DEADLINE_MS = 3000;

/** 访客首页分区行数量上限 */
export const GUEST_HOME_ROW_COUNT = 5;

/** 每个分区行展示的最新条数上限（跨源合并后） */
export const GUEST_HOME_ROW_ITEM_LIMIT = 10;

/**
 * 分区行最小条数：第 1 页内容少于此数的分类视为空壳目录（如 CMS 源的
 * 「电影」主分类常只剩占位条目，真实内容散落在动作片等子分类），由同组替补顶上。
 */
const GUEST_HOME_ROW_MIN_ITEMS = 6;

/** 分区组数量在行数上限外的冗余组数（第 6 组纪录片做替补冗余） */
const GUEST_HOME_ROW_GROUP_EXTRA = 1;

/** 聚合分类行 Redis 缓存 key（db 层自动拼 cache: 前缀） */
const GUEST_HOME_ROWS_CACHE_KEY = 'guest-home-rows';

/** 聚合缓存整 key TTL（秒）：覆盖每日定时任务和调度偏移 */
const GUEST_HOME_ROWS_TTL_SECONDS = 26 * 60 * 60;

/** 聚合缓存软新鲜期：浏览器 Cache-Control 依据（过期后由首次请求触发后台更新） */
const GUEST_HOME_ROWS_FRESH_MS = 55 * 60 * 1000;

interface GuestHomeRowsCacheEnvelope {
  written?: number;
  fingerprints?: Record<string, string>;
  rows: GuestHomeCategoryRow[];
  freshUntil: number;
}

function withSoftDeadline<T>(
  promise: Promise<T>,
  deadlineMs: number,
  fallback: T,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }),
    new Promise<T>((resolve) => {
      timeoutId = setTimeout(() => resolve(fallback), deadlineMs);
    }),
  ]);
}

/**
 * 并行拉取单个源内各分区组候选（每组按候选序取首个内容达标的分类作为该源行）：
 * 主分类空壳（第 1 页内容过少）时由同组子分类替补，单候选失败自动顺延下一个。
 * 条目按最新更新排序、标注来源后裁剪到行内条数上限；全组无达标候选则该组缺行。
 */
async function fetchSourceGuestHomeRows(
  source: SourceSiteItem,
  categories: SourceCategoryItem[],
): Promise<GuestHomeCategoryRow[]> {
  const groups = pickGuestHomeRowCategoryGroups(
    categories,
    GUEST_HOME_ROW_COUNT + GUEST_HOME_ROW_GROUP_EXTRA,
  );
  const allCandidates = groups.flatMap((group) => group.candidates);
  const settled = await Promise.allSettled(
    allCandidates.map(async (category) => {
      const list = await fetchSourceVideoList(
        source,
        String(category.type_id),
        1,
      );
      return sortSourceVideoItemsByLatest(list.items).map((item) => ({
        ...item,
        sourceKey: source.key,
        sourceName: source.name,
      }));
    }),
  );
  const itemsByTypeId = new Map<string, SourceVideoItem[]>();
  settled.forEach((result, index) => {
    if (result.status !== 'fulfilled') return;
    itemsByTypeId.set(String(allCandidates[index].type_id), result.value);
  });

  const rows: GuestHomeCategoryRow[] = [];
  for (const group of groups) {
    if (rows.length >= GUEST_HOME_ROW_COUNT) break;
    const winner = group.candidates.find(
      (candidate) =>
        (itemsByTypeId.get(String(candidate.type_id))?.length ?? 0) >=
        GUEST_HOME_ROW_MIN_ITEMS,
    );
    if (!winner) continue;
    const typeId = String(winner.type_id);
    const items = itemsByTypeId.get(typeId);
    if (!items) continue;
    rows.push({ typeId, typeName: group.typeName, items });
  }
  return rows;
}

/** Banner 预热默认软超时预算（cron 后台 6s，前台 miss 降为 2.5s 不拖慢首屏） */
const HERO_PREWARM_DEFAULT_DEADLINE_MS = 6000;
const HERO_PREWARM_FOREGROUND_DEADLINE_MS = 2500;
const HERO_PREWARM_CANDIDATE_LIMIT = 12;
const HERO_PREWARM_BATCH_SIZE = 4;

/**
 * 为访客首页候选推荐片预热 Banner 16:9 横图与简介（TMDB + 豆瓣剧照双源），
 * 将命中清晰横图的字段写回条目，使首屏直出高清 Banner 且推荐位优先排有图影片。
 */
async function prewarmGuestHomeHeroBackdrops(
  rows: GuestHomeCategoryRow[],
  deadlineMs: number,
): Promise<void> {
  if (rows.length === 0 || deadlineMs <= 0) return;

  const candidates = selectGuestHeroCandidates(rows, {
    limit: HERO_PREWARM_CANDIDATE_LIMIT,
  }).map((entry) => entry.item);

  if (candidates.length === 0) return;

  const deadlineAt = Date.now() + deadlineMs;
  for (let i = 0; i < candidates.length; i += HERO_PREWARM_BATCH_SIZE) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 200) break;
    const batch = candidates.slice(i, i + HERO_PREWARM_BATCH_SIZE);
    await withSoftDeadline(
      Promise.allSettled(
        batch.map(async (item) => {
          const info = await resolveHeroInfoByTitle(item.title, item.year);
          if (!info?.backdrop) return;
          item.heroBackdrop = info.backdrop;
          if (info.overview) item.heroOverview = info.overview;
          if (info.genres?.length) item.heroGenres = info.genres;
          if (info.cast?.length) item.heroCast = info.cast;
        }),
      ),
      remaining,
      [],
    );
  }
}

/**
 * 聚合访客首页分类行（多源跨源合并）：
 * 逐源从分类缓存挑组拉第 1 页，同组名跨源合并去重（标题+年份，保留最新条目），
 * 顺带预热前排候选片的 Banner 横图并写入 Redis 聚合缓存。
 */
export async function aggregateGuestHomeRows(options?: {
  heroPrewarmTimeoutMs?: number;
  requireCacheWrite?: boolean;
}): Promise<GuestHomeCategoryRow[]> {
  if (managed() && !(await canCompute())) return [];
  // 访客模式关闭（或访客源集合为空）时 getGuestSources() 返回空：
  // 此处直接跳过上游拉取与缓存写入，定时聚合与 ?only=guest-home-rows 手动触发也随之跳过
  const sources = await getGuestSources();
  const usable = sources.filter((s) => s.api?.trim());
  if (usable.length === 0) return [];

  const sourceItems: SourceSiteItem[] = usable.map((s) => ({
    key: s.key,
    name: s.name,
    api: s.api,
  }));
  const categories = await getBrowsableCategories(usable);
  const categorySets = usable.map(
    (site) => categories.get(site.key)?.categories ?? [],
  );

  const perSourceRows = await Promise.all(
    usable.map((s, i) =>
      categorySets[i].length > 0
        ? fetchSourceGuestHomeRows(sourceItems[i], categorySets[i])
        : Promise.resolve([] as GuestHomeCategoryRow[]),
    ),
  );

  // 按组名跨源合并：同组条目混合来源，去重后保留最新
  const rowsByTypeName = new Map<string, GuestHomeCategoryRow>();
  for (const rows of perSourceRows) {
    for (const row of rows) {
      const existing = rowsByTypeName.get(row.typeName);
      if (!existing) {
        rowsByTypeName.set(row.typeName, {
          ...row,
          items: row.items.slice(0, GUEST_HOME_ROW_ITEM_LIMIT),
        });
        continue;
      }
      existing.items = mergeSourceVideoItemsByLatest(
        [existing.items, row.items],
        GUEST_HOME_ROW_ITEM_LIMIT,
      );
    }
  }
  const merged = Array.from(rowsByTypeName.values()).slice(
    0,
    GUEST_HOME_ROW_COUNT,
  );

  // 上游暂时不可用时保留最近一次成功聚合。
  if (!merged.length) {
    if (options?.requireCacheWrite) throw new Error('访客首页未能聚合有效内容');
    return [];
  }
  // 预热 Banner 候选片清晰横图（预算内执行，失败静默不影响主流程）
  try {
    await prewarmGuestHomeHeroBackdrops(
      merged,
      options?.heroPrewarmTimeoutMs ?? HERO_PREWARM_DEFAULT_DEADLINE_MS,
    );
  } catch {
    // 预热异常不影响分类行返回
  }

  try {
    const envelope: GuestHomeRowsCacheEnvelope = {
      ...(managed()
        ? {
            written: Date.now(),
            fingerprints: Object.fromEntries(
              usable.map((site) => [site.key, digest(site.api)]),
            ),
          }
        : {}),
      rows: merged,
      freshUntil: Date.now() + GUEST_HOME_ROWS_FRESH_MS,
    };
    await db.setCache(
      GUEST_HOME_ROWS_CACHE_KEY,
      envelope,
      managed()
        ? Math.max(
            GUEST_HOME_ROWS_TTL_SECONDS,
            (await cacheSeconds('guest')).retention,
          )
        : GUEST_HOME_ROWS_TTL_SECONDS,
    );
  } catch (error) {
    if (options?.requireCacheWrite) throw error;
    // 缓存写失败不阻塞返回，下次聚合重试
  }
  return merged;
}

/** 纯读聚合缓存（绝不回源聚合）；未命中返回 null */
export async function readCachedGuestHomeRows(): Promise<{
  rows: GuestHomeCategoryRow[];
  freshUntil: number;
} | null> {
  try {
    const worker = !managed() || (await canCompute());
    const raw = worker
      ? await db.getCache(GUEST_HOME_ROWS_CACHE_KEY)
      : await readPublished(GUEST_HOME_ROWS_CACHE_KEY);
    if (!raw || typeof raw !== 'object') return null;
    const envelope = raw as GuestHomeRowsCacheEnvelope;
    if (!Array.isArray(envelope.rows)) return null;
    if (managed()) {
      const sources = await getGuestSources();
      const rows = envelope.rows
        .map((row) => ({
          ...row,
          items: row.items.filter((item) =>
            sources.some(
              (site) =>
                site.key === item.sourceKey &&
                envelope.fingerprints?.[site.key] === digest(site.api),
            ),
          ),
        }))
        .filter((row) => row.items.length);
      return {
        rows,
        freshUntil: (envelope.written ?? 0) + (await policy()).ttl.guest * 1000,
      };
    }
    return { rows: envelope.rows, freshUntil: envelope.freshUntil || 0 };
  } catch {
    return null;
  }
}

const inflightRows = new Map<string, Promise<GuestHomeCategoryRow[]>>();

function refreshHomeRows() {
  return dedupeInFlight(inflightRows, GUEST_HOME_ROWS_CACHE_KEY, () =>
    aggregateGuestHomeRows({
      heroPrewarmTimeoutMs: HERO_PREWARM_FOREGROUND_DEADLINE_MS,
    }),
  );
}

/**
 * 供前台 API 使用：优先读聚合缓存；miss 时现场聚合并回写（走各源 SWR 列表缓存，可控耗时）。
 */
export async function getGuestHomeAggregatedRows(): Promise<{
  rows: GuestHomeCategoryRow[];
  freshUntil: number;
}> {
  const cached = await readCachedGuestHomeRows();
  if (managed() && !(await canCompute()))
    return cached ?? { rows: [], freshUntil: 0 };
  if (cached && cached.rows.length > 0) {
    if (cached.freshUntil <= Date.now())
      retainBackgroundTask(refreshHomeRows());
    return cached;
  }
  try {
    const rows = await refreshHomeRows();
    return {
      rows,
      freshUntil: rows.length > 0 ? Date.now() + GUEST_HOME_ROWS_FRESH_MS : 0,
    };
  } catch {
    return { rows: [], freshUntil: 0 };
  }
}

/**
 * 获取未登录访客首页的 SSR 预取数据（多访客源聚合）。
 * 聚合缓存命中时随 HTML 直出全部分类行；未就绪时 rows 缺省，客户端拉
 * /api/guest-home/rows 补齐。
 */
export async function getServerInitialGuestHomeData(): Promise<
  GuestHomeInitialData | undefined
> {
  const deadlineAt = Date.now() + GUEST_HOME_SSR_DEADLINE_MS;
  const remainingMs = () => Math.max(0, deadlineAt - Date.now());

  try {
    const guestSources = await withSoftDeadline(
      getGuestSources().catch(() => []),
      remainingMs(),
      [],
    );
    const sources = guestSources
      .filter((s) => s.api?.trim())
      .map((s) => ({ key: s.key, name: s.name, api: s.api }));
    if (sources.length === 0) {
      return undefined;
    }

    const cached = await withSoftDeadline(
      readCachedGuestHomeRows(),
      remainingMs(),
      null,
    );
    if (!cached || cached.rows.length === 0) {
      return { sources };
    }
    if (cached.freshUntil <= Date.now() && (!managed() || (await canCompute())))
      retainBackgroundTask(refreshHomeRows());
    return { sources, categoryRows: cached.rows };
  } catch {
    return undefined;
  }
}
