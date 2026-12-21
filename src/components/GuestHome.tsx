'use client';

import { ChevronRight, Film, Tv } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { HeroBannerItem } from '@/lib/admin.types';
import { getAuthInfoFromCookieHeader } from '@/lib/auth';
import { HOME_RENDER_LIMITS } from '@/lib/constants/home';
import { buildHeroContinueItems } from '@/lib/continue-watching-display';
import { subscribeToDataUpdates } from '@/lib/db.client';
import {
  ensureGuestPlayRecordsStorageSync,
  GUEST_PLAY_RECORDS_STORAGE_KEY,
  readGuestPlayRecords,
} from '@/lib/guest-play-records';
import {
  clearBrowserAuthCookies,
  hasBrowserAuthCookie,
} from '@/lib/login-modal';
import { prefetchPlayTarget } from '@/lib/play-prefetch.client';
import {
  type GuestHomeCategoryRow,
  type GuestHomeInitialData,
  selectGuestHeroCandidates,
  type SourceVideoItem,
} from '@/lib/source-browser-shared';
import type { PlayRecord } from '@/lib/types';
import { processImageUrl } from '@/lib/utils';
import { usePrefetchPlayRoute } from '@/hooks/usePrefetchPlayRoute';

import HeroCarousel, {
  type HeroContinueItem,
  type HeroRecommendedItem,
} from '@/components/HeroCarousel';

/**
 * 竖版海报卡：聚合分类行共用。点击后立即进入 /play 由播放页跨访客源寻源（失败降级至标注源）；
 * 封面挂掉时降级占位。
 */
function PosterCard({
  item,
  itemKey,
  broken,
  onBroken,
  onPlay,
}: {
  item: SourceVideoItem;
  itemKey: string;
  broken: boolean;
  onBroken: (key: string) => void;
  onPlay: (item: SourceVideoItem) => void;
}) {
  return (
    <div
      className='group cursor-pointer'
      onClick={() => onPlay(item)}
      role='button'
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPlay(item);
        }
      }}
    >
      <div className='relative aspect-[2/3] overflow-hidden rounded-lg bg-[#e5e8ee] shadow-sm transition-all duration-300 group-hover:scale-[1.03] group-hover:shadow-lg group-hover:shadow-black/15 dark:bg-[#292c33]'>
        {item.poster && !broken ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={processImageUrl(item.poster)}
            alt={item.title}
            className='h-full w-full object-cover'
            loading='lazy'
            referrerPolicy='no-referrer'
            onError={() => onBroken(itemKey)}
          />
        ) : (
          <div className='flex h-full w-full flex-col items-center justify-center text-[#868c96]'>
            <Tv className='mb-1 h-8 w-8 opacity-50' />
            <span className='text-xs'>无封面</span>
          </div>
        )}
        {item.remarks && (
          <span className='absolute left-1.5 top-1.5 max-w-[85%] truncate rounded bg-[#00b84d] px-1.5 py-0.5 text-[10px] font-medium text-white'>
            {item.remarks}
          </span>
        )}
        {item.year && (
          <span className='absolute right-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white backdrop-blur-sm'>
            {item.year}
          </span>
        )}
        {/* hover 播放遮罩 */}
        <div className='absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-300 group-hover:bg-black/30 group-hover:opacity-100'>
          <span className='flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-[#0b3a10]'>
            <Film className='h-5 w-5' />
          </span>
        </div>
      </div>
      <p className='mt-1.5 line-clamp-1 text-sm font-medium text-[#111214] transition-colors group-hover:text-[#009940] dark:text-[#f5f7fc] dark:group-hover:text-[#57e07a]'>
        {item.title}
      </p>
    </div>
  );
}

/** 分区标题行：分类名 + 「更多」跳片源库 */
function CategoryRowHeader({
  typeName,
  moreHref,
}: {
  typeName: string;
  moreHref: string;
}) {
  return (
    <div className='mb-2.5 flex items-center justify-between gap-4'>
      {/* 对齐登录态首页（爱奇艺式）：纯文字 20px/medium，无前置装饰 */}
      <h2 className='min-w-0 truncate text-lg sm:text-xl font-medium text-[#111214] dark:text-[#f5f7fc]'>
        {typeName}
      </h2>
      <Link
        href={moreHref}
        prefetch={false}
        className='inline-flex shrink-0 items-center gap-0.5 text-sm text-[#868c96] transition-colors hover:text-[#009940] dark:hover:text-[#57e07a]'
      >
        更多
        <ChevronRight className='h-3.5 w-3.5' />
      </Link>
    </div>
  );
}

/** 聚合分区行：标题 + 单行横滑海报卡（跨源混合来源） */
function CategoryRowItems({
  sourceKey,
  row,
  brokenPosterIds,
  onBrokenPoster,
  onPlay,
}: {
  sourceKey: string;
  row: GuestHomeCategoryRow;
  brokenPosterIds: Set<string>;
  onBrokenPoster: (id: string) => void;
  onPlay: (item: SourceVideoItem) => void;
}) {
  // 聚合行的 typeId 可能属于另一个源，按同一条目的来源和分类名定位。
  const itemWithSource = row.items.find((item) => item.sourceKey);
  const targetSource = itemWithSource?.sourceKey || sourceKey;
  const params = new URLSearchParams();
  if (targetSource) params.set('source', targetSource);
  params.set('type_name', itemWithSource?.type_name?.trim() || row.typeName);
  params.set('home_category', row.typeName);
  return (
    <section className='mt-10'>
      <CategoryRowHeader
        typeName={row.typeName}
        moreHref={`/source-browser?${params.toString()}`}
      />
      <div className='flex gap-3 overflow-x-auto scrollbar-hide px-1 pb-1'>
        {row.items.map((item) => {
          const itemKey = `${item.sourceKey || sourceKey}:${item.id}`;
          return (
            <div
              key={itemKey}
              className='w-[128px] shrink-0 sm:w-[140px] md:w-[150px] lg:min-w-[7.5rem] lg:w-[calc((100%-60px)/6)] xl:w-[calc((100%-144px)/7)]'
            >
              <PosterCard
                item={item}
                itemKey={itemKey}
                broken={brokenPosterIds.has(itemKey)}
                onBroken={onBrokenPoster}
                onPlay={onPlay}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** 聚合行骨架：聚合缓存未就绪时占位 */
function RowSkeleton() {
  return (
    <div className='flex gap-3 overflow-hidden px-1 pb-1'>
      {Array.from({ length: 8 }).map((_, i) => (
        <div
          key={i}
          className='w-[128px] shrink-0 sm:w-[140px] md:w-[150px] lg:min-w-[7.5rem] lg:w-[calc((100%-60px)/6)] xl:w-[calc((100%-144px)/7)]'
        >
          <div className='aspect-[2/3] animate-pulse rounded-lg bg-[#e5e8ee] dark:bg-[#292c33]' />
          <div className='mt-2 h-3.5 animate-pulse rounded bg-[#e5e8ee] dark:bg-[#292c33]' />
        </div>
      ))}
    </div>
  );
}

async function fetchGuestHomeRows(): Promise<GuestHomeCategoryRow[]> {
  try {
    const res = await fetch('/api/guest-home/rows', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.categoryRows) ? data.categoryRows : [];
  } catch {
    return [];
  }
}

function buildGuestPlayUrl(
  item: SourceVideoItem,
  defaultSourceKey?: string,
): string {
  const params = new URLSearchParams();
  const title = item.title?.trim() || '';
  const fallbackSource = item.sourceKey || defaultSourceKey || '';
  if (title) {
    // 聚合行条目不固定来源：立即进 /play 由播放页跨访客源精确寻源，
    // 附带 fsource/fid 作为搜源无结果时的兜底来源，避免在首页阻塞等待搜索响应
    params.set('title', title);
    if (item.year) params.set('year', item.year);
    if (fallbackSource) params.set('fsource', fallbackSource);
    if (item.id) params.set('fid', item.id);
  } else {
    if (fallbackSource) params.set('source', fallbackSource);
    if (item.id) params.set('id', item.id);
    if (item.year) params.set('year', item.year);
  }
  return `/play?${params.toString()}`;
}

const EMPTY_GUEST_RECORDS: Record<string, PlayRecord> = {};
const EMPTY_SUBSCRIBE = () => () => {
  // noop subscription for client hydration flag
};

let guestRecordsVersion = 0;
let cachedGuestRecordsRaw: string | null | undefined;
let cachedGuestRecordsVersion = -1;
let cachedGuestRecordsSnapshot: Record<string, PlayRecord> =
  EMPTY_GUEST_RECORDS;

function getGuestRecordsSnapshot(): Record<string, PlayRecord> {
  if (typeof window === 'undefined') return EMPTY_GUEST_RECORDS;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(GUEST_PLAY_RECORDS_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw !== null && raw === cachedGuestRecordsRaw) {
    return cachedGuestRecordsSnapshot;
  }
  if (
    raw === null &&
    cachedGuestRecordsRaw === null &&
    cachedGuestRecordsVersion === guestRecordsVersion
  ) {
    return cachedGuestRecordsSnapshot;
  }
  const next = readGuestPlayRecords();
  cachedGuestRecordsRaw = raw;
  cachedGuestRecordsVersion = guestRecordsVersion;
  cachedGuestRecordsSnapshot = next;
  return next;
}

function subscribeGuestRecords(onStoreChange: () => void): () => void {
  ensureGuestPlayRecordsStorageSync();
  return subscribeToDataUpdates<Record<string, PlayRecord>>(
    'playRecordsUpdated',
    (records) => {
      guestRecordsVersion += 1;
      try {
        cachedGuestRecordsRaw = window.localStorage.getItem(
          GUEST_PLAY_RECORDS_STORAGE_KEY,
        );
      } catch {
        cachedGuestRecordsRaw = null;
      }
      cachedGuestRecordsVersion = guestRecordsVersion;
      cachedGuestRecordsSnapshot = records;
      onStoreChange();
    },
  );
}

/**
 * 访客版首页（爱奇艺式多源聚合分区）：未登录用户可见，展示访客源集合
 * 聚合去重后的各分类最新内容；搜索走顶部搜索框进 /search（服务端已限访客源）。
 * 点击条目不固定来源：立即进 /play 并行跨访客源寻源（无匹配时回退至标注源），「更多」跳片源库。
 * 登录后由 首页路由 切换回常规首页。
 */
export default function GuestHome({
  initialData,
  customBanners,
}: {
  initialData?: GuestHomeInitialData;
  customBanners?: HeroBannerItem[];
}) {
  const router = useRouter();
  usePrefetchPlayRoute();
  const [fetchedRows, setFetchedRows] = useState<GuestHomeCategoryRow[]>();
  const rowsRequestRef = useRef<Promise<GuestHomeCategoryRow[]> | null>(null);
  const hasInitialRows = Boolean(initialData?.categoryRows?.length);
  const [prevHasInitialRows, setPrevHasInitialRows] = useState(hasInitialRows);
  if (prevHasInitialRows !== hasInitialRows) {
    setPrevHasInitialRows(hasInitialRows);
    if (hasInitialRows) {
      setFetchedRows(undefined);
    }
  }
  const rows = hasInitialRows ? initialData?.categoryRows : fetchedRows;
  const [brokenPosterIds, setBrokenPosterIds] = useState<Set<string>>(
    () => new Set(),
  );
  // 本地播放记录（SSR 返回空快照、客户端通过 external store 同步，避免 hydration mismatch）
  const guestRecords = useSyncExternalStore(
    subscribeGuestRecords,
    getGuestRecordsSnapshot,
    () => EMPTY_GUEST_RECORDS,
  );
  const guestRecordsHydrated = useSyncExternalStore(
    EMPTY_SUBSCRIBE,
    () => true,
    () => false,
  );

  // SSR 按访客渲染后，其他标签页可能已写入新会话。只清理当前格式不完整的 Cookie。
  useEffect(() => {
    if (!hasBrowserAuthCookie()) return;
    const authInfo = getAuthInfoFromCookieHeader(document.cookie);
    if (
      !authInfo?.username ||
      !authInfo.signature ||
      !Number.isFinite(authInfo.timestamp)
    ) {
      clearBrowserAuthCookies();
    }
  }, []);

  const onBrokenPoster = useCallback((id: string) => {
    setBrokenPosterIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const primarySourceKey = initialData?.sources?.[0]?.key || '';

  const goPlay = useCallback(
    (item: SourceVideoItem) => {
      const targetUrl = buildGuestPlayUrl(item, primarySourceKey);
      prefetchPlayTarget(targetUrl);
      router.push(targetUrl);
    },
    [primarySourceKey, router],
  );

  // SSR 未直出聚合行（缓存未就绪/软超时）时补拉一次聚合接口
  useEffect(() => {
    if (hasInitialRows) {
      rowsRequestRef.current = null;
      return;
    }
    // StrictMode 会重新订阅，两个 effect 共用同一次补拉。
    let active = true;
    rowsRequestRef.current ??= fetchGuestHomeRows();
    void rowsRequestRef.current.then((result) => {
      if (active) setFetchedRows(result);
    });
    return () => {
      active = false;
    };
  }, [hasInitialRows]);

  // 首屏 Banner「继续播放」帧：直接取浏览器本地缓存，与登录首页复用同一构建逻辑
  const heroContinueItems = useMemo<HeroContinueItem[]>(
    () =>
      buildHeroContinueItems(
        guestRecords,
        null,
        HOME_RENDER_LIMITS.HERO_CONTINUE,
      ),
    [guestRecords],
  );

  // 首屏 Banner 推荐补齐帧：剧集与综艺为主、热门电影最多 1~2 帧，各品类内优先排已预热清晰 16:9 横图的影片
  const heroRecommendedItems = useMemo<HeroRecommendedItem[]>(() => {
    const excludeTitles = new Set<string>([
      ...(customBanners ?? []).map((item) => item.title.trim()).filter(Boolean),
      ...heroContinueItems.map((item) => item.title.trim()).filter(Boolean),
    ]);
    const candidates = selectGuestHeroCandidates(rows ?? [], {
      limit: 12,
      prioritizeBackdrop: true,
      excludeTitles,
      isExcludedItem: (item) =>
        brokenPosterIds.has(`${item.sourceKey || primarySourceKey}:${item.id}`),
    });

    return candidates.map(({ item, rowTypeName }) => {
      const itemKey = `${item.sourceKey || primarySourceKey}:${item.id}`;
      const href = buildGuestPlayUrl(item, primarySourceKey);

      return {
        key: itemKey,
        title: item.title,
        poster: item.poster,
        year: item.year,
        badgeLabel: rowTypeName,
        backdrop: item.heroBackdrop,
        overview: item.heroOverview,
        genres: item.heroGenres,
        cast: item.heroCast,
        href,
        onSelect: () => {
          goPlay(item);
        },
      };
    });
  }, [
    customBanners,
    rows,
    primarySourceKey,
    brokenPosterIds,
    heroContinueItems,
    goPlay,
  ]);

  return (
    <div className='overflow-visible pb-10'>
      {/* 爱奇艺式首屏大轮播：管理员自定义 Banner 优先，其次继续播放，其余帧位由访客源精选补齐 */}
      <HeroCarousel
        customItems={customBanners}
        continueItems={heroContinueItems}
        recommendedItems={heroRecommendedItems}
        loading={!rows && !customBanners?.length}
        deferEnrich={!guestRecordsHydrated && (customBanners?.length ?? 0) < 8}
        enableTrailer={false}
      />

      {!rows?.length ? (
        !rows ? (
          /* 聚合行补拉中：骨架占位 */
          <div className='space-y-6 pt-4'>
            <RowSkeleton />
            <RowSkeleton />
          </div>
        ) : (
          /* 聚合缓存未就绪（cron 未跑/聚合失败） */
          <div className='py-12 text-center'>
            <div className='mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-[#e5e8ee] dark:bg-[#292c33]'>
              <Tv className='h-7 w-7 text-[#868c96]' />
            </div>
            <p className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
              内容准备中，请稍后刷新重试
            </p>
          </div>
        )
      ) : (
        /* 爱奇艺式多源聚合分区行 */
        rows.map((row) => (
          <CategoryRowItems
            key={row.typeName}
            sourceKey={primarySourceKey}
            row={row}
            brokenPosterIds={brokenPosterIds}
            onBrokenPoster={onBrokenPoster}
            onPlay={goPlay}
          />
        ))
      )}
    </div>
  );
}
