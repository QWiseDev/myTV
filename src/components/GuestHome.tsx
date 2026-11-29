'use client';

import { ChevronRight, Film, LogIn, Tv } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  clearBrowserAuthCookies,
  hasBrowserAuthCookie,
  openLoginModal,
} from '@/lib/login-modal';
import {
  type GuestHomeCategoryRow,
  type GuestHomeInitialData,
  type SourceVideoItem,
} from '@/lib/source-browser-shared';
import { processImageUrl } from '@/lib/utils';
import { usePrefetchPlayRoute } from '@/hooks/usePrefetchPlayRoute';

import PageLayout from '@/components/PageLayout';

/**
 * 竖版海报卡：聚合分类行共用。点击直达 /play（source 取条目来源源），
 * 封面挂掉时降级占位，右下角标注来源源名（跨源聚合行）。
 */
function PosterCard({
  item,
  broken,
  onBroken,
  onPlay,
}: {
  item: SourceVideoItem;
  broken: boolean;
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
        {item.sourceName && (
          <span className='absolute bottom-1.5 right-1.5 max-w-[70%] truncate rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white/90 backdrop-blur-sm'>
            {item.sourceName}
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
  return (
    <section className='mt-6'>
      <CategoryRowHeader
        typeName={row.typeName}
        moreHref={`/source-browser?source=${encodeURIComponent(sourceKey)}&type_id=${encodeURIComponent(row.typeId)}`}
      />
      <div className='flex gap-3 overflow-x-auto scrollbar-hide px-1 pb-1'>
        {row.items.map((item) => (
          <div
            key={`${item.sourceKey || sourceKey}:${item.id}`}
            className='w-[128px] shrink-0 sm:w-[140px] md:w-[150px]'
          >
            <PosterCard
              item={item}
              broken={brokenPosterIds.has(
                `${item.sourceKey || sourceKey}:${item.id}`,
              )}
              onBroken={onBrokenPoster}
              onPlay={onPlay}
            />
          </div>
        ))}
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
 * （mtzy.me / iqiyizyapi.com / bfzy.tv / xinlangapi.com）聚合去重后的各分类最新内容，
 * 搜索走顶部搜索框进 /search（服务端已限访客源），点击条目直达 /play，
 * 「更多」跳片源库。登录后由 src/app/page.tsx 切换回常规首页。
 */
export default function GuestHome({
  initialData,
}: {
  initialData?: GuestHomeInitialData;
}) {
  const router = useRouter();
  usePrefetchPlayRoute();
  // 源级错误（如访客源全部不可用）由 SSR 空数据兜底展示，此处仅保留展示位
  const sourceError: string | null = null;
  const [rows, setRows] = useState<GuestHomeCategoryRow[]>(
    initialData?.categoryRows ?? [],
  );
  /** SSR 未直出聚合行时补拉一次 /api/guest-home/rows（ref 防重入，避免缓存空时无限循环） */
  const [fetchingRows, setFetchingRows] = useState(false);
  const [rowsFetchFailed, setRowsFetchFailed] = useState(false);
  const rowsFetchStartedRef = useRef(false);
  const [brokenPosterIds, setBrokenPosterIds] = useState<Set<string>>(
    () => new Set(),
  );

  // SSR 已按访客渲染但浏览器仍残留失效/旧版登录 cookie 时立即清理，避免其他页继续误判为已登录
  useEffect(() => {
    if (hasBrowserAuthCookie()) {
      clearBrowserAuthCookies();
    }
  }, []);

  const goPlay = useCallback(
    (item: SourceVideoItem) => {
      const params = new URLSearchParams();
      if (item.sourceKey) params.set('source', item.sourceKey);
      params.set('id', item.id);
      if (item.title) params.set('title', item.title);
      if (item.year) params.set('year', item.year);
      router.push(`/play?${params.toString()}`);
    },
    [router],
  );

  const onBrokenPoster = useCallback((id: string) => {
    setBrokenPosterIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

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

  return (
    <PageLayout activePath='/' guest>
      <div className='mx-auto max-w-[1500px] px-4 pt-2 pb-10 md:px-8'>
        {sourceError ? (
          <div className='mt-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400'>
            {sourceError}
          </div>
        ) : (
          <>
            {/* 访客模式提示条：登录失效/未登录时给出醒目的恢复入口 */}
            <div className='mt-3 flex items-center justify-between gap-3 rounded-lg border border-[#00b84d]/25 bg-[#00b84d]/[0.07] px-4 py-2'>
              <p className='min-w-0 text-xs text-[#5c626c] dark:text-[#9aa0ab]'>
                当前为访客模式，可观看 4
                个精选片源；登录后可享播放记录、收藏、搜索与全部片源
              </p>
              <button
                onClick={openLoginModal}
                className='inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs font-semibold text-[#009940] hover:underline dark:text-[#57e07a]'
              >
                <LogIn className='h-3.5 w-3.5' />
                立即登录
              </button>
            </div>

            {/* 小节标题 */}
            <div className='mt-5 flex items-center gap-2'>
              <span className='h-4 w-1 shrink-0 rounded-full bg-[#00b84d]' />
              <h2 className='text-lg font-bold text-[#111214] dark:text-[#f5f7fc]'>
                精选推荐
              </h2>
            </div>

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
                  brokenPosterIds={brokenPosterIds}
                  onBrokenPoster={onBrokenPoster}
                  onPlay={goPlay}
                />
              ))
            )}

            {/* 底部登录引导条 */}
            <div className='mt-8 flex flex-col items-center justify-between gap-4 rounded-2xl border border-[#00b84d]/20 bg-[#00b84d]/[0.06] px-6 py-5 sm:flex-row dark:border-[#00d157]/20 dark:bg-[#00d157]/[0.06]'>
              <div className='text-center sm:text-left'>
                <p className='text-sm font-semibold text-[#111214] dark:text-[#f5f7fc]'>
                  想要播放记录、收藏夹和全部片源？
                </p>
                <p className='mt-0.5 text-xs text-[#868c96]'>
                  登录后自动同步观看进度，解锁完整功能
                </p>
              </div>
              <button
                onClick={openLoginModal}
                className='inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[#00b84d] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#009940] active:scale-95'
              >
                <LogIn className='h-4 w-4' />
                立即登录
              </button>
            </div>
          </>
        )}
      </div>
    </PageLayout>
  );
}
