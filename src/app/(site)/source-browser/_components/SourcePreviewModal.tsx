'use client';

import { Tv } from 'lucide-react';

import type {
  DoubanItem,
  SearchResult as GlobalSearchResult,
} from '@/lib/types';

import { SourcePoster } from './SourcePoster';
import type { BangumiSubject, Item } from '../types';

interface SourcePreviewModalProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  data: GlobalSearchResult | null;
  item: Item | null;
  sourceName?: string;
  douban: DoubanItem | null;
  doubanLoading: boolean;
  bangumi: BangumiSubject | null;
  bangumiLoading: boolean;
  searchPick: GlobalSearchResult | null;
  onClose: () => void;
  onPlay: (item: Item) => void;
}

export function SourcePreviewModal({
  open,
  loading,
  error,
  data,
  item,
  sourceName,
  douban,
  doubanLoading,
  bangumi,
  bangumiLoading,
  searchPick,
  onClose,
  onPlay,
}: SourcePreviewModalProps) {
  if (!open) return null;

  const desc =
    (data?.desc && data.desc.trim()) ||
    (searchPick?.desc && String(searchPick.desc).trim()) ||
    (item?.remarks && item.remarks.trim());

  return (
    <div
      className='fixed inset-0 z-[1000] flex items-center justify-center bg-black/70 backdrop-blur-sm px-3 py-6 sm:p-4 pb-20 md:pb-4 animate-fadeIn'
      role='dialog'
      aria-modal='true'
      onClick={onClose}
    >
      <div
        className='w-full max-w-4xl bg-white dark:bg-[#111214] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] md:max-h-[88vh] border border-[#e5e8ee] dark:border-[#3a3d44] animate-scaleIn'
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部：标题 + 关闭 */}
        <div className='flex items-center justify-between px-5 sm:px-6 py-3.5 border-b border-[#e5e8ee] dark:border-[#3a3d44] shrink-0'>
          <h3 className='text-lg font-bold text-[#111214] dark:text-[#f5f7fc] truncate'>
            详情预览
          </h3>
          <button
            className='w-8 h-8 flex items-center justify-center rounded-lg text-[#868c96] hover:text-[#111214] dark:hover:text-[#f5f7fc] hover:bg-[#e5e8ee] dark:hover:bg-[#292c33] transition-colors'
            onClick={onClose}
            title='关闭'
            aria-label='关闭'
          >
            <svg
              className='w-5 h-5'
              fill='none'
              stroke='currentColor'
              viewBox='0 0 24 24'
            >
              <path
                strokeLinecap='round'
                strokeLinejoin='round'
                strokeWidth={2}
                d='M6 18L18 6M6 6l12 12'
              />
            </svg>
          </button>
        </div>

        {/* 内容区 */}
        <div className='p-5 sm:p-6 overflow-auto flex-1'>
          {loading ? (
            <div className='flex flex-col items-center justify-center py-12'>
              <div className='w-10 h-10 border-[3px] border-[#00b84d] border-t-transparent rounded-full animate-spin mb-3'></div>
              <div className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
                加载详情...
              </div>
            </div>
          ) : error ? (
            <div className='px-4 py-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-600 dark:text-red-400'>
              {error}
            </div>
          ) : !data ? (
            <div className='text-center py-12'>
              <div className='w-16 h-16 mx-auto mb-3 rounded-full bg-[#e5e8ee] dark:bg-[#292c33] flex items-center justify-center'>
                <Tv className='w-7 h-7 text-[#868c96]' />
              </div>
              <div className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
                暂无详情
              </div>
            </div>
          ) : (
            <div className='flex flex-col md:flex-row gap-5'>
              {/* 左侧海报 */}
              <div className='shrink-0 md:w-[200px]'>
                <div className='relative w-[132px] md:w-full aspect-[2/3] rounded-lg overflow-hidden bg-[#e5e8ee] dark:bg-[#292c33]'>
                  <SourcePoster
                    src={item?.poster}
                    alt={item?.title || data.title || '封面'}
                    emptyLabel='暂无封面'
                    iconClassName='w-10 h-10 opacity-50 mb-1.5'
                    sizes='200px'
                  />
                </div>
              </div>

              {/* 右侧信息 */}
              <div className='flex-1 min-w-0'>
                <div className='flex items-center gap-2.5 flex-wrap'>
                  <span className='text-lg font-bold text-[#111214] dark:text-[#f5f7fc]'>
                    {data.title || item?.title}
                  </span>
                  {douban?.rate && (
                    <span className='px-2 py-0.5 rounded bg-[#00b84d] text-white text-xs font-bold'>
                      豆瓣 {douban.rate}
                    </span>
                  )}
                  {!douban?.rate && bangumi?.rating?.score && (
                    <span className='px-2 py-0.5 rounded bg-[#00b84d] text-white text-xs font-bold'>
                      Bangumi {bangumi.rating.score}
                    </span>
                  )}
                </div>

                {/* 元信息行 */}
                <div className='mt-2 text-sm text-[#5c626c] dark:text-[#9aa0ab] space-y-1'>
                  <div>
                    <span className='text-[#868c96]'>年份 </span>
                    {data.year || item?.year || '—'}
                  </div>
                  <div>
                    <span className='text-[#868c96]'>来源 </span>
                    {sourceName}
                  </div>
                </div>

                {/* 分类标签 */}
                {(item?.type_name || data?.class) && (
                  <div className='mt-2.5 flex flex-wrap gap-2'>
                    {item?.type_name && (
                      <span className='px-2 py-0.5 rounded border border-[#d5d9e0] dark:border-[#3a3d44] text-xs text-[#5c626c] dark:text-[#9aa0ab]'>
                        {item.type_name}
                      </span>
                    )}
                    {data?.class && (
                      <span className='px-2 py-0.5 rounded border border-[#d5d9e0] dark:border-[#3a3d44] text-xs text-[#5c626c] dark:text-[#9aa0ab]'>
                        {data.class}
                      </span>
                    )}
                  </div>
                )}

                {/* 简介 */}
                {desc && (
                  <p className='mt-3.5 text-sm leading-6 text-[#5c626c] dark:text-[#9aa0ab] max-h-36 overflow-auto whitespace-pre-line'>
                    {desc}
                  </p>
                )}

                {/* 豆瓣 / Bangumi 扩展信息 */}
                <div className='mt-4 space-y-3'>
                  {doubanLoading && !bangumiLoading && (
                    <div className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
                      加载豆瓣信息...
                    </div>
                  )}
                  {douban && (
                    <div className='text-sm space-y-1'>
                      {douban.directors && douban.directors.length > 0 && (
                        <div className='flex'>
                          <span className='w-11 shrink-0 text-[#868c96]'>
                            导演
                          </span>
                          <span className='flex-1 min-w-0 text-[#5c626c] dark:text-[#9aa0ab] line-clamp-1'>
                            {douban.directors.join(' / ')}
                          </span>
                        </div>
                      )}
                      {douban.cast && douban.cast.length > 0 && (
                        <div className='flex'>
                          <span className='w-11 shrink-0 text-[#868c96]'>
                            主演
                          </span>
                          <span className='flex-1 min-w-0 text-[#5c626c] dark:text-[#9aa0ab] line-clamp-2'>
                            {douban.cast.slice(0, 8).join(' / ')}
                          </span>
                        </div>
                      )}
                      {douban.genres && douban.genres.length > 0 && (
                        <div className='flex flex-wrap gap-2 pt-0.5'>
                          {douban.genres.map((g: string) => (
                            <span
                              key={g}
                              className='px-2 py-0.5 rounded border border-[#d5d9e0] dark:border-[#3a3d44] text-xs text-[#5c626c] dark:text-[#9aa0ab]'
                            >
                              {g}
                            </span>
                          ))}
                        </div>
                      )}
                      {douban.plot_summary && (
                        <p className='text-xs leading-6 text-[#5c626c] dark:text-[#9aa0ab] pt-1'>
                          {douban.plot_summary}
                        </p>
                      )}
                    </div>
                  )}

                  {bangumiLoading && (
                    <div className='text-sm text-[#5c626c] dark:text-[#9aa0ab]'>
                      加载 Bangumi 信息...
                    </div>
                  )}
                  {bangumi && (
                    <div className='text-sm space-y-1'>
                      {bangumi.date && (
                        <div className='flex'>
                          <span className='w-11 shrink-0 text-[#868c96]'>
                            首播
                          </span>
                          <span className='flex-1 min-w-0 text-[#5c626c] dark:text-[#9aa0ab]'>
                            {bangumi.date}
                          </span>
                        </div>
                      )}
                      {Array.isArray(bangumi.tags) &&
                        bangumi.tags.length > 0 && (
                          <div className='flex flex-wrap gap-2 pt-0.5'>
                            {bangumi.tags.slice(0, 10).map((t) => (
                              <span
                                key={t.name}
                                className='px-2 py-0.5 rounded border border-[#d5d9e0] dark:border-[#3a3d44] text-xs text-[#5c626c] dark:text-[#9aa0ab]'
                              >
                                {t.name}
                              </span>
                            ))}
                          </div>
                        )}
                      {bangumi.summary && (
                        <p className='text-xs leading-6 text-[#5c626c] dark:text-[#9aa0ab] pt-1'>
                          {bangumi.summary}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className='px-5 sm:px-6 py-3.5 border-t border-[#e5e8ee] dark:border-[#3a3d44] flex items-center justify-between gap-3 shrink-0'>
          <div className='text-xs sm:text-sm text-[#5c626c] dark:text-[#9aa0ab] truncate'>
            {data?.class || item?.type_name}
          </div>
          <div className='flex items-center gap-2.5 shrink-0'>
            <button
              onClick={onClose}
              className='px-4 py-2 rounded-lg border border-[#d5d9e0] dark:border-[#3a3d44] text-[#5c626c] dark:text-[#9aa0ab] hover:bg-[#e5e8ee] dark:hover:bg-[#292c33] text-sm font-medium transition-colors'
            >
              取消
            </button>
            <button
              onClick={() => {
                if (item) onPlay(item);
              }}
              className='inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#00b84d] hover:bg-[#009940] text-white text-sm font-semibold transition-colors'
            >
              <svg className='w-4 h-4' fill='currentColor' viewBox='0 0 20 20'>
                <path d='M6.3 2.841A1.5 1.5 0 004 4.11V15.89a1.5 1.5 0 002.3 1.269l9.344-5.89a1.5 1.5 0 000-2.538L6.3 2.84z' />
              </svg>
              立即播放
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
