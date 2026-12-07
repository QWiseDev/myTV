'use client';

import { Play, SlidersHorizontal, Tv } from 'lucide-react';
import { useRouter } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';

import { seedPlayHandoff } from '@/lib/play-handoff.client';
import { SearchResult } from '@/lib/types';
import { getImageFallbackUrls } from '@/lib/utils';
import { buildPlayUrl } from '@/lib/video-card-utils';

import type { SearchFilterCategory } from '@/components/SearchResultFilter';

import type { SearchFilterValues } from '../hooks/useSearchFilters';

// 渐进式加载配置（横向卡片列表，爱奇艺搜索结果式）
const INITIAL_BATCH_SIZE = 10;
const LOAD_MORE_BATCH_SIZE = 6;
const LOAD_MORE_ROOT_MARGIN = '320px';

// 排序选项（yearOrder 对应爱奇艺「综合排序」式文字页签）
const YEAR_ORDER_OPTIONS: {
  label: string;
  value: SearchFilterValues['yearOrder'];
}[] = [
  { label: '综合排序', value: 'none' },
  { label: '年份最新', value: 'desc' },
  { label: '年份最早', value: 'asc' },
];

/** 搜索关键词绿色高亮（爱奇艺式：命中词以品牌绿显示） */
function HighlightText({ text, keyword }: { text: string; keyword: string }) {
  const q = keyword.trim();
  if (!q) return <>{text}</>;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return (
    <>
      {parts.map((seg, i) =>
        seg.toLowerCase() === q.toLowerCase() ? (
          <span key={i} className='text-[#00b84d] dark:text-[#57e07a]'>
            {seg}
          </span>
        ) : (
          <React.Fragment key={i}>{seg}</React.Fragment>
        ),
      )}
    </>
  );
}

/** 筛选行页签（爱奇艺片库式：纯文字 + 淡绿选中胶囊） */
function PillTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type='button'
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-sm transition-colors ${
        active
          ? 'bg-[#009940]/10 font-medium text-[#009940] dark:bg-[#00d157]/10 dark:text-[#00d157]'
          : 'text-[#5c626c] hover:text-[#111214] dark:text-white/60 dark:hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

// 聚合分组统计：取集数众数、来源名集合与豆瓣 ID 众数
const computeGroupStats = (group: SearchResult[]) => {
  const episodes = (() => {
    const countMap = new Map<number, number>();
    group.forEach((g) => {
      const len = g.episodes?.length || 0;
      if (len > 0) countMap.set(len, (countMap.get(len) || 0) + 1);
    });
    let max = 0;
    let res = 0;
    countMap.forEach((v, k) => {
      if (v > max) {
        max = v;
        res = k;
      }
    });
    return res;
  })();

  const source_names = Array.from(
    new Set(group.map((g) => g.source_name).filter(Boolean)),
  ) as string[];

  const douban_id = (() => {
    const countMap = new Map<number, number>();
    group.forEach((g) => {
      if (g.douban_id && g.douban_id > 0) {
        countMap.set(g.douban_id, (countMap.get(g.douban_id) || 0) + 1);
      }
    });
    let max = 0;
    let res: number | undefined;
    countMap.forEach((v, k) => {
      if (v > max) {
        max = v;
        res = k;
      }
    });
    return res;
  })();

  return { episodes, source_names, douban_id };
};

export interface VideoResultsSectionProps {
  viewMode: 'agg' | 'all';
  setViewMode: (mode: 'agg' | 'all') => void;
  filterAll: SearchFilterValues;
  setFilterAll: (values: SearchFilterValues) => void;
  filterAgg: SearchFilterValues;
  setFilterAgg: (values: SearchFilterValues) => void;
  filterOptions: {
    categoriesAll: SearchFilterCategory[];
    categoriesAgg: SearchFilterCategory[];
  };
  filteredAllResults: SearchResult[];
  filteredAggResults: [string, SearchResult[]][];
  searchQuery: string;
  isLoading: boolean;
  totalSources: number;
  completedSources: number;
  useFluidSearch: boolean;
}

/* eslint-disable @next/next/no-img-element -- 片源海报为远程任意域，沿用站内通用 img 方案 */

/** 海报块（爱奇艺式：2:3 竖版 + 右下角集数/备注角标；代理 + 兜底链与全站一致） */
function PosterBlock({
  poster,
  title,
  badge,
}: {
  poster: string;
  title: string;
  badge?: string;
}) {
  const [srcIndex, setSrcIndex] = useState(0);
  // 与 VideoCard 相同的图片链：主图（含豆瓣代理）+ 兜底，全部失败露出占位
  const candidates = getImageFallbackUrls(poster);
  const src = candidates[Math.min(srcIndex, candidates.length - 1)];
  return (
    <div className='relative aspect-[2/3] w-[104px] shrink-0 overflow-hidden rounded-lg bg-[#eef0f4] transition-transform duration-300 group-hover:scale-[1.03] dark:bg-[#232426] sm:w-[128px]'>
      {src && srcIndex < candidates.length ? (
        <img
          src={src}
          alt={title}
          className='h-full w-full object-cover'
          loading='lazy'
          onError={() => setSrcIndex((i) => i + 1)}
        />
      ) : (
        <div className='flex h-full w-full flex-col items-center justify-center text-[#868c96]'>
          <Tv className='mb-1 h-8 w-8 opacity-50' />
          <span className='text-xs'>无封面</span>
        </div>
      )}
      {badge && (
        <span className='absolute bottom-1.5 right-1.5 max-w-[90%] truncate rounded-[4px] bg-black/60 px-1.5 py-0.5 text-xs text-white/90 backdrop-blur-sm'>
          {badge}
        </span>
      )}
    </div>
  );
}

/** 标题下角标行（年份 / 类型 / 备注） */
function MetaBadges({
  year,
  typeName,
  remarks,
}: {
  year?: string;
  typeName?: string;
  remarks?: string;
}) {
  return (
    <div className='mt-2 flex flex-wrap items-center gap-1.5'>
      {year && year !== 'unknown' && (
        <span className='rounded-[4px] border border-[#d5d9e0] px-1.5 py-0.5 text-xs text-[#5c626c] dark:border-[#3a3d44] dark:text-white/60'>
          {year}
        </span>
      )}
      {typeName && (
        <span className='rounded-[4px] border border-[#d5d9e0] px-1.5 py-0.5 text-xs text-[#5c626c] dark:border-[#3a3d44] dark:text-white/60'>
          {typeName}
        </span>
      )}
      {remarks && (
        <span className='rounded-[4px] border border-[#009940]/40 px-1.5 py-0.5 text-xs text-[#009940] dark:border-[#00d157]/50 dark:text-[#00d157]'>
          {remarks}
        </span>
      )}
    </div>
  );
}

/** 绿色立即播放按钮行（爱奇艺式渐变胶囊） */
function PlayButtonRow({
  onPlay,
  extra,
}: {
  onPlay: () => void;
  extra?: React.ReactNode;
}) {
  return (
    <div className='mt-auto flex items-center gap-3 pt-3'>
      <button
        type='button'
        onClick={onPlay}
        className='inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#00c25f] to-[#009940] px-5 py-2 text-sm font-semibold text-white transition-all hover:shadow-lg hover:shadow-[#00b84d]/30'
      >
        <Play className='h-4 w-4' />
        立即播放
      </button>
      {extra}
    </div>
  );
}

/* eslint-enable @next/next/no-img-element */

/**
 * 影视搜索结果区（爱奇艺搜索页式）：
 * 「筛选」折叠按钮 + 聚合开关，展开后为来源/标题/年份/排序筛选行；
 * 下方为横向结果卡片列表（海报左、标题/角标/来源/简介右、绿色立即播放），
 * 搜索关键词在标题中以品牌绿高亮，滚动到底部渐进加载下一批。
 */
export function VideoResultsSection({
  viewMode,
  setViewMode,
  filterAll,
  setFilterAll,
  filterAgg,
  setFilterAgg,
  filterOptions,
  filteredAllResults,
  filteredAggResults,
  searchQuery,
  isLoading,
}: VideoResultsSectionProps) {
  const router = useRouter();
  const [filtersOpen, setFiltersOpen] = useState(false);

  const isAgg = viewMode === 'agg';
  const categories = isAgg
    ? filterOptions.categoriesAgg
    : filterOptions.categoriesAll;
  const values: SearchFilterValues = isAgg ? filterAgg : filterAll;
  const changeValues = (patch: Partial<SearchFilterValues>) => {
    const next = { ...values, ...patch };
    if (isAgg) setFilterAgg(next);
    else setFilterAll(next);
  };

  const results: (SearchResult | [string, SearchResult[]])[] = isAgg
    ? filteredAggResults
    : filteredAllResults;
  const total = results.length;

  // 渐进式加载（筛选/视图切换时重置）
  const [visibleCount, setVisibleCount] = useState(INITIAL_BATCH_SIZE);
  const [prevResetKey, setPrevResetKey] = useState({ results, viewMode });
  if (prevResetKey.results !== results || prevResetKey.viewMode !== viewMode) {
    setPrevResetKey({ results, viewMode });
    setVisibleCount(INITIAL_BATCH_SIZE);
  }
  const shown = results.slice(0, Math.min(visibleCount, total));
  const hasMore = visibleCount < total;

  // 滚动哨兵自动追加下一批
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore) {
          setVisibleCount((c) => Math.min(c + LOAD_MORE_BATCH_SIZE, total));
        }
      },
      { rootMargin: LOAD_MORE_ROOT_MARGIN },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, total]);

  /** 跳转播放页（聚合卡走标题匹配 prefer 并透传手头多源缓存，单源卡走 source+id 直达） */
  const goPlay = (params: {
    source?: string;
    id?: string;
    title: string;
    year?: string;
    doubanId?: number;
    detail?: SearchResult;
    sources?: SearchResult[];
  }) => {
    seedPlayHandoff({
      source: params.source,
      id: params.id,
      title: params.title,
      year: params.year,
      detail: params.detail,
      sources: params.sources,
    });
    const query =
      searchQuery.trim() && searchQuery.trim() !== params.title
        ? searchQuery.trim()
        : '';
    const url = buildPlayUrl({
      from: 'search',
      isAggregate: !params.source || !params.id,
      source: params.source,
      id: params.id,
      title: params.title,
      year: params.year,
      doubanId: params.doubanId,
      query,
    });
    if (!url) return;
    router.push(url);
  };

  return (
    <>
      {/* 控件行：筛选折叠按钮 + 聚合开关 */}
      <div className='mb-1 mt-3 flex items-center justify-between'>
        <button
          type='button'
          onClick={() => setFiltersOpen((o) => !o)}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm transition-colors ${
            filtersOpen
              ? 'bg-[#009940]/10 font-medium text-[#009940] dark:bg-[#00d157]/10 dark:text-[#00d157]'
              : 'text-[#5c626c] hover:text-[#111214] dark:text-white/60 dark:hover:text-white'
          }`}
        >
          <SlidersHorizontal className='h-4 w-4' />
          筛选
        </button>

        <label className='flex shrink-0 cursor-pointer select-none items-center gap-2'>
          <span className='text-xs text-[#5c626c] dark:text-white/60'>
            聚合
          </span>
          <span className='relative inline-block h-5 w-9'>
            <input
              type='checkbox'
              className='sr-only peer'
              checked={isAgg}
              onChange={() => setViewMode(isAgg ? 'all' : 'agg')}
            />
            <span className='absolute inset-0 rounded-full bg-[#d5d9e0] transition-colors peer-checked:bg-[#00b84d] dark:bg-[#3a3d44] dark:peer-checked:bg-[#00d157]' />
            <span className='absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4' />
          </span>
        </label>
      </div>

      {/* 筛选展开区（爱奇艺片库式筛选行：来源 / 标题 / 年份 / 排序） */}
      {filtersOpen && (
        <div className='mb-3 mt-2 max-h-[260px] space-y-1.5 overflow-y-auto rounded-xl border border-[#e5e8ee] bg-white p-3 dark:border-[#3a3d44] dark:bg-[#1c1d1f]'>
          {categories.map((cat) => (
            <div key={cat.key} className='flex items-start gap-1.5'>
              <span className='shrink-0 select-none py-1 text-sm text-[#868c96] dark:text-white/40'>
                {cat.label}
              </span>
              <div className='flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-1.5'>
                {cat.options.map((opt) => (
                  <PillTab
                    key={opt.value}
                    active={values[cat.key] === opt.value}
                    onClick={() => changeValues({ [cat.key]: opt.value })}
                  >
                    {opt.label}
                  </PillTab>
                ))}
              </div>
            </div>
          ))}
          <div className='flex items-start gap-1.5'>
            <span className='shrink-0 select-none py-1 text-sm text-[#868c96] dark:text-white/40'>
              排序
            </span>
            <div className='flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-1.5'>
              {YEAR_ORDER_OPTIONS.map((opt) => (
                <PillTab
                  key={opt.value}
                  active={values.yearOrder === opt.value}
                  onClick={() => changeValues({ yearOrder: opt.value })}
                >
                  {opt.label}
                </PillTab>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 结果列表：爱奇艺式横向卡片 */}
      {total === 0 && isLoading ? (
        <div className='mt-2 space-y-6'>
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className='flex gap-4'>
              <div className='aspect-[2/3] w-[104px] animate-pulse rounded-lg bg-[#eef0f4] dark:bg-[#232426] sm:w-[128px]' />
              <div className='flex-1 space-y-3 py-1'>
                <div className='h-5 w-1/2 animate-pulse rounded bg-[#eef0f4] dark:bg-[#232426]' />
                <div className='h-3.5 w-1/3 animate-pulse rounded bg-[#eef0f4] dark:bg-[#232426]' />
                <div className='h-9 w-32 animate-pulse rounded-full bg-[#eef0f4] dark:bg-[#232426]' />
              </div>
            </div>
          ))}
        </div>
      ) : total === 0 ? (
        <p className='py-14 text-center text-sm text-[#9aa0ab] dark:text-[#6b727c]'>
          未找到相关结果
        </p>
      ) : (
        <div className='divide-y divide-[#eef0f4] dark:divide-[#292c33]'>
          {shown.map((item, index) => {
            if (isAgg) {
              const [, group] = item as [string, SearchResult[]];
              const head = group[0];
              const stats = computeGroupStats(group);
              const desc = group.find((g) => g.desc?.trim())?.desc?.trim();
              const episodeLabel =
                head?.remarks ||
                (stats.episodes > 0 ? `${stats.episodes}集全` : '');
              const cardPlay = () =>
                goPlay({
                  title: head?.title || '',
                  year: head?.year,
                  doubanId: stats.douban_id,
                  detail: head,
                  sources: group,
                });
              return (
                <div
                  key={`agg-${head?.title}-${head?.year}-${index}`}
                  className='group flex gap-4 py-4 sm:py-5'
                >
                  <button
                    type='button'
                    onClick={cardPlay}
                    className='shrink-0 cursor-pointer'
                    aria-label={`播放${head?.title || ''}`}
                  >
                    <PosterBlock
                      poster={head?.poster || ''}
                      title={head?.title || ''}
                      badge={episodeLabel}
                    />
                  </button>
                  <div className='flex min-w-0 flex-1 flex-col'>
                    <button
                      type='button'
                      onClick={cardPlay}
                      className='self-start text-left'
                    >
                      <h3 className='line-clamp-2 text-lg font-semibold text-[#111214] transition-colors group-hover:text-[#009940] dark:text-[#f5f7fc] dark:group-hover:text-[#57e07a]'>
                        <HighlightText
                          text={head?.title || ''}
                          keyword={searchQuery}
                        />
                      </h3>
                    </button>
                    <MetaBadges
                      year={head?.year}
                      typeName={head?.type_name}
                      remarks={head?.remarks}
                    />
                    <p className='mt-1.5 truncate text-sm text-[#9aa0ab] dark:text-[#8a8a8a]'>
                      来源：{stats.source_names.join(' / ') || '暂无'}
                    </p>
                    {desc && (
                      <p className='mt-1.5 line-clamp-2 text-sm leading-6 text-[#9aa0ab] dark:text-[#8a8a8a]'>
                        {desc}
                      </p>
                    )}
                    <PlayButtonRow
                      onPlay={cardPlay}
                      extra={
                        stats.source_names.length > 1 ? (
                          <span className='text-xs text-[#9aa0ab] dark:text-[#8a8a8a]'>
                            {stats.source_names.length} 个片源
                          </span>
                        ) : null
                      }
                    />
                  </div>
                </div>
              );
            }

            const searchItem = item as SearchResult;
            const episodeLabel =
              searchItem.remarks ||
              (searchItem.episodes.length > 0
                ? `${searchItem.episodes.length}集全`
                : '');
            const cardPlay = () =>
              goPlay({
                source: searchItem.source,
                id: searchItem.id,
                title: searchItem.title,
                year: searchItem.year,
                doubanId: searchItem.douban_id,
                detail: searchItem,
              });
            return (
              <div
                key={`all-${searchItem.source}-${searchItem.id}`}
                className='group flex gap-4 py-4 sm:py-5'
              >
                <button
                  type='button'
                  onClick={cardPlay}
                  className='shrink-0 cursor-pointer'
                  aria-label={`播放${searchItem.title}`}
                >
                  <PosterBlock
                    poster={searchItem.poster}
                    title={searchItem.title}
                    badge={episodeLabel}
                  />
                </button>
                <div className='flex min-w-0 flex-1 flex-col'>
                  <button
                    type='button'
                    onClick={cardPlay}
                    className='self-start text-left'
                  >
                    <h3 className='line-clamp-2 text-lg font-semibold text-[#111214] transition-colors group-hover:text-[#009940] dark:text-[#f5f7fc] dark:group-hover:text-[#57e07a]'>
                      <HighlightText
                        text={searchItem.title}
                        keyword={searchQuery}
                      />
                    </h3>
                  </button>
                  <MetaBadges
                    year={searchItem.year}
                    typeName={searchItem.type_name}
                    remarks={searchItem.remarks}
                  />
                  <p className='mt-1.5 truncate text-sm text-[#9aa0ab] dark:text-[#8a8a8a]'>
                    来源：{searchItem.source_name || '暂无'}
                  </p>
                  {searchItem.desc?.trim() && (
                    <p className='mt-1.5 line-clamp-2 text-sm leading-6 text-[#9aa0ab] dark:text-[#8a8a8a]'>
                      {searchItem.desc.trim()}
                    </p>
                  )}
                  <PlayButtonRow onPlay={cardPlay} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 渐进加载哨兵与提示 */}
      <div ref={sentinelRef} className='flex items-center justify-center py-4'>
        {hasMore ? (
          <div className='text-xs text-[#868c96]'>下滑加载更多</div>
        ) : total > INITIAL_BATCH_SIZE ? (
          <div className='text-xs text-[#868c96]'>
            已显示全部 {total} 个结果
          </div>
        ) : null}
      </div>
    </>
  );
}
