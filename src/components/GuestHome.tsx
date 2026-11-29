'use client';

import { ChevronRight, Film, Loader, Tv } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { HOME_RENDER_LIMITS } from '@/lib/constants/home';
import { buildHeroContinueItems } from '@/lib/continue-watching-display';
import { subscribeToDataUpdates } from '@/lib/db.client';
import {
  ensureGuestPlayRecordsStorageSync,
  readGuestPlayRecords,
} from '@/lib/guest-play-records';
import {
  clearBrowserAuthCookies,
  hasBrowserAuthCookie,
} from '@/lib/login-modal';
import {
  type GuestHomeCategoryRow,
  type GuestHomeInitialData,
  type SourceVideoItem,
} from '@/lib/source-browser-shared';
import type { PlayRecord } from '@/lib/types';
import { processImageUrl } from '@/lib/utils';
import { usePrefetchPlayRoute } from '@/hooks/usePrefetchPlayRoute';

import HeroCarousel, {
  type HeroContinueItem,
  type HeroRecommendedItem,
} from '@/components/HeroCarousel';
import PageLayout from '@/components/PageLayout';

/**
 * 竖版海报卡：聚合分类行共用。点击后先跨访客源搜索可用源再进 /play，
 * pending 时封面遮罩转圈；封面挂掉时降级占位。
 */
function PosterCard({
  item,
  broken,
  pending,
  onBroken,
  onPlay,
}: {
  item: SourceVideoItem;
  broken: boolean;
  pending?: boolean;
  onBroken: (id: string) => void;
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
            onError={() => onBroken(item.id)}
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
        {/* hover 播放遮罩；点击后跳转中显示转圈（跨访客源搜索可用源） */}
        <div
          className={`absolute inset-0 flex items-center justify-center transition-all duration-300 ${
            pending
              ? 'bg-black/40 opacity-100'
              : 'bg-black/0 opacity-0 group-hover:bg-black/30 group-hover:opacity-100'
          }`}
        >
          {pending ? (
            <Loader className='h-7 w-7 animate-spin text-white' />
          ) : (
            <span className='flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-[#0b3a10]'>
              <Film className='h-5 w-5' />
            </span>
          )}
        </div>
      </div>
      <p className='mt-1.5 line-clamp-1 text-sm font-medium text-[#111214] transition-colors group-hover:text-[#009940] dark:text-[#f5f7fc] dark:group-hover:text-[#57e07a]'>
        {item.title}
      </p>
    </div>
  );
}

/** 分区标题行：爱奇艺绿竖条 + 分类名 + 「更多」跳片源库（带 type_id 预选） */
function CategoryRowHeader({
  typeName,
  moreHref,
}: {
  typeName: string;
  moreHref: string;
}) {
  return (
    <div className='mb-2.5 flex items-center justify-between gap-4'>
      <div className='flex min-w-0 items-center gap-2'>
        <span className='h-4 w-1 shrink-0 rounded-full bg-[#00b84d]' />
        <h2 className='truncate text-lg font-bold text-[#111214] dark:text-[#f5f7fc]'>
          {typeName}
        </h2>
      </div>
      <Link
        href={moreHref}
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
  pendingPlayKey,
  brokenPosterIds,
  onBrokenPoster,
  onPlay,
}: {
  sourceKey: string;
  row: GuestHomeCategoryRow;
  pendingPlayKey: string | null;
  brokenPosterIds: Set<string>;
  onBrokenPoster: (id: string) => void;
  onPlay: (item: SourceVideoItem) => void;
}) {
  return (
    <section className='mt-6'>
      <CategoryRowHeader
        typeName={row.typeName}
        moreHref={`/source-browser?source=${encodeURIComponent(sourceKey)}&type_id=${encodeURIComponent(row.typeId)}`}
      />
      <div className='flex gap-3 overflow-x-auto scrollbar-hide px-1 pb-1'>
        {row.items.map((item) => {
          const itemKey = `${item.sourceKey || sourceKey}:${item.id}`;
          return (
            <div
              key={itemKey}
              className='w-[128px] shrink-0 sm:w-[140px] md:w-[150px]'
            >
              <PosterCard
                item={item}
                broken={brokenPosterIds.has(itemKey)}
                pending={pendingPlayKey === itemKey}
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
        <div key={i} className='w-[128px] shrink-0 sm:w-[140px] md:w-[150px]'>
          <div className='aspect-[2/3] animate-pulse rounded-lg bg-[#e5e8ee] dark:bg-[#292c33]' />
          <div className='mt-2 h-3.5 animate-pulse rounded bg-[#e5e8ee] dark:bg-[#292c33]' />
        </div>
      ))}
    </div>
  );
}

/**
 * 访客版首页（爱奇艺式多源聚合分区）：未登录用户可见，展示访客源集合
 * 聚合去重后的各分类最新内容；搜索走顶部搜索框进 /search（服务端已限访客源）。
 * 点击条目不固定来源：先跨访客源精确搜索可用源再进 /play，「更多」跳片源库。
 * 登录后由 src/app/page.tsx 切换回常规首页。
 */
export default function GuestHome({
  initialData,
}: {
  initialData?: GuestHomeInitialData;
}) {
  const router = useRouter();
  usePrefetchPlayRoute();
  const [rows, setRows] = useState<GuestHomeCategoryRow[]>(
    initialData?.categoryRows ?? [],
  );
  /** SSR 未直出聚合行时补拉一次 /api/guest-home/rows（ref 防重入，避免缓存空时无限循环） */
  const [fetchingRows, setFetchingRows] = useState(false);
  const [rowsFetchFailed, setRowsFetchFailed] = useState(false);
  const rowsFetchStartedRef = useRef(false);
  /** 点击跳转中的条目（跨源搜索可用源期间显示转圈） */
  const [pendingPlayKey, setPendingPlayKey] = useState<string | null>(null);
  const [brokenPosterIds, setBrokenPosterIds] = useState<Set<string>>(
    () => new Set(),
  );
  // 本地播放记录（客户端挂载后读取，避免 SSR hydration mismatch）
  const [guestRecords, setGuestRecords] = useState<Record<string, PlayRecord>>(
    {},
  );
  const [guestRecordsHydrated, setGuestRecordsHydrated] = useState(false);

  // SSR 已按访客渲染但浏览器仍残留失效/旧版登录 cookie 时立即清理，避免其他页继续误判为已登录
  useEffect(() => {
    if (hasBrowserAuthCookie()) {
      clearBrowserAuthCookies();
    }
  }, []);

  // 读取并订阅浏览器本地播放记录，供首屏 HeroCarousel「继续播放」帧使用
  useEffect(() => {
    ensureGuestPlayRecordsStorageSync();
    setGuestRecords(readGuestPlayRecords());
    setGuestRecordsHydrated(true);

    return subscribeToDataUpdates<Record<string, PlayRecord>>(
      'playRecordsUpdated',
      (records) => {
        setGuestRecords(records);
      },
    );
  }, []);

  const onBrokenPoster = useCallback((id: string) => {
    setBrokenPosterIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const goPlay = useCallback(
    async (item: SourceVideoItem) => {
      const itemKey = `${item.sourceKey || ''}:${item.id}`;
      setPendingPlayKey(itemKey);
      try {
        // 聚合行条目不固定来源：点击时跨访客源精确搜索，取服务端
        // 优先级/健康度排序后的首个可用源，防止标注源已失效
        const searchParams = new URLSearchParams({
          q: item.title,
          mode: 'exact',
          title: item.title,
        });
        if (item.year) searchParams.set('year', item.year);
        const res = await fetch(`/api/search?${searchParams.toString()}`);
        if (res.ok) {
          const data = (await res.json()) as {
            results?: Array<{ source?: string; id?: string }>;
          };
          const first = (data.results || []).find(
            (r): r is { source: string; id: string } =>
              Boolean(r.source) && Boolean(r.id),
          );
          if (first) {
            const params = new URLSearchParams({
              source: first.source,
              id: first.id,
              title: item.title,
            });
            if (item.year) params.set('year', item.year);
            router.push(`/play?${params.toString()}`);
            return;
          }
        }
      } catch {
        // 搜索失败走下方兜底
      }
      // 兜底：按聚合条目标注的源直跳（播放页内仍可换源）
      const params = new URLSearchParams();
      if (item.sourceKey) params.set('source', item.sourceKey);
      params.set('id', item.id);
      if (item.title) params.set('title', item.title);
      if (item.year) params.set('year', item.year);
      router.push(`/play?${params.toString()}`);
      setPendingPlayKey(null);
    },
    [router],
  );

  // SSR 未直出聚合行（缓存未就绪/软超时）时补拉一次聚合接口
  useEffect(() => {
    if (initialData?.categoryRows && initialData.categoryRows.length > 0)
      return;
    if (rowsFetchStartedRef.current) return;
    rowsFetchStartedRef.current = true;
    let cancelled = false;
    setFetchingRows(true);
    (async () => {
      try {
        const res = await fetch('/api/guest-home/rows', { cache: 'no-store' });
        if (!res.ok) throw new Error('获取内容失败');
        const data = (await res.json()) as {
          categoryRows?: GuestHomeCategoryRow[];
        };
        if (cancelled) return;
        if (Array.isArray(data.categoryRows) && data.categoryRows.length > 0) {
          setRows(data.categoryRows);
        } else {
          setRowsFetchFailed(true);
        }
      } catch {
        if (!cancelled) setRowsFetchFailed(true);
      } finally {
        if (!cancelled) setFetchingRows(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialData]);

  const primarySourceKey = initialData?.sources?.[0]?.key || 'iqiyizyapi.com';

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

  // 首屏 Banner 推荐补齐帧：优先排已预热确认有清晰 16:9 横图的影片，其次其余电影/剧集条目
  const heroRecommendedItems = useMemo<HeroRecommendedItem[]>(() => {
    const priorityRows = [
      ...rows.filter((r) => /电影|剧集|电视/.test(r.typeName)),
      ...rows.filter((r) => !/电影|剧集|电视/.test(r.typeName)),
    ];
    const withBackdrop: HeroRecommendedItem[] = [];
    const withoutBackdrop: HeroRecommendedItem[] = [];
    const seenTitles = new Set<string>();

    for (const row of priorityRows) {
      for (const item of row.items) {
        const title = item.title?.trim();
        const itemKey = `${item.sourceKey || primarySourceKey}:${item.id}`;
        if (!title || !item.poster || brokenPosterIds.has(itemKey)) continue;
        if (seenTitles.has(title)) continue;
        seenTitles.add(title);

        const params = new URLSearchParams();
        if (item.sourceKey || primarySourceKey) {
          params.set('source', item.sourceKey || primarySourceKey);
        }
        params.set('id', item.id);
        params.set('title', item.title);
        if (item.year) params.set('year', item.year);

        const candidate: HeroRecommendedItem = {
          key: itemKey,
          title: item.title,
          poster: item.poster,
          year: item.year,
          badgeLabel: row.typeName,
          backdrop: item.heroBackdrop,
          overview: item.heroOverview,
          genres: item.heroGenres,
          cast: item.heroCast,
          href: `/play?${params.toString()}`,
          onSelect: () => {
            void goPlay(item);
          },
        };

        if (item.heroBackdrop) {
          withBackdrop.push(candidate);
        } else {
          withoutBackdrop.push(candidate);
        }
      }
    }

    return [...withBackdrop, ...withoutBackdrop].slice(0, 12);
  }, [rows, primarySourceKey, brokenPosterIds, goPlay]);

  return (
    <PageLayout activePath='/' guest>
      <div className='overflow-visible pb-10'>
        {/* 爱奇艺式首屏大轮播：替换原空置「精选推荐」，继续播放取本地缓存，其余帧位由访客源精选补齐 */}
        <HeroCarousel
          continueItems={heroContinueItems}
          recommendedItems={heroRecommendedItems}
          loading={fetchingRows && rows.length === 0 && !rowsFetchFailed}
          deferEnrich={!guestRecordsHydrated}
          enableTrailer={false}
        />

        {rows.length === 0 ? (
          fetchingRows && !rowsFetchFailed ? (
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
              pendingPlayKey={pendingPlayKey}
              brokenPosterIds={brokenPosterIds}
              onBrokenPoster={onBrokenPoster}
              onPlay={goPlay}
            />
          ))
        )}
      </div>
    </PageLayout>
  );
}
