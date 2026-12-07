'use client';

import { ChevronRight, LayoutGrid, Server, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import {
  clearSearchHistory,
  getSearchHistory,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import { navigateToSearchQuery } from '@/lib/search-navigation';

interface SourceSite {
  key: string;
  name: string;
  api: string;
}

interface SourceCategory {
  type_id: string | number;
  type_name: string;
}

interface HeaderSearchPanelProps {
  open: boolean;
  onClose: () => void;
}

const PANEL_CACHE_TTL_MS = 2 * 60 * 1000;
let cachedSitesEntry: { data: SourceSite[]; expireAt: number } | null = null;
const cachedCategoriesMap = new Map<
  string,
  { data: SourceCategory[]; expireAt: number }
>();

export function clearHeaderSearchPanelCache(): void {
  cachedSitesEntry = null;
  cachedCategoriesMap.clear();
}

/**
 * 顶部搜索框聚焦弹层（爱奇艺筛选面板式）：
 * 上半区为搜索历史（可清空），下半区为筛选区——
 * 「站点」行展示片源库能力核验后的来源站（默认爱奇艺），
 * 「分类」行展示当前站点的分类；点击分类带 source/type_id 参数
 * 跳转片源库并选中对应选项，底部「查看全部筛选」直达片源库。
 * 仅桌面端搜索框挂载。
 */
export default function HeaderSearchPanel({
  open,
  onClose,
}: HeaderSearchPanelProps) {
  const router = useRouter();
  const categoriesAbortRef = useRef<AbortController | null>(null);

  const [history, setHistory] = useState<string[]>([]);
  const [sites, setSites] = useState<SourceSite[]>([]);
  const [sitesFailed, setSitesFailed] = useState(false);
  const [activeSourceKey, setActiveSourceKey] = useState('');
  const [categoryState, setCategoryState] = useState<{
    sourceKey: string;
    items: SourceCategory[];
    failed: boolean;
  }>({ sourceKey: '', items: [], failed: false });
  const [prevOpen, setPrevOpen] = useState(open);

  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setSitesFailed(false);
      if (categoryState.failed) {
        setCategoryState({ sourceKey: '', items: [], failed: false });
      }
    }
  }

  const categories =
    categoryState.sourceKey === activeSourceKey ? categoryState.items : [];
  const categoriesFailed =
    categoryState.sourceKey === activeSourceKey ? categoryState.failed : false;
  const categoriesLoading = Boolean(
    open && activeSourceKey && categoryState.sourceKey !== activeSourceKey,
  );

  // 点击面板外部 / Esc 关闭（表单容器带 data-search-panel-root）
  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest?.('[data-search-panel-root]')) onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  // 打开时拉取搜索历史（登录走云端、访客走本地缓存）+ 片源库来源站
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getSearchHistory()
      .then((list) => {
        if (!cancelled) {
          setHistory(Array.isArray(list) ? list.slice(0, 12) : []);
        }
      })
      .catch(() => {
        // 历史获取失败时静默保持为空
      });
    const unsubscribe = subscribeToDataUpdates<string[]>(
      'searchHistoryUpdated',
      (list) => {
        if (!cancelled) {
          setHistory(Array.isArray(list) ? list.slice(0, 12) : []);
        }
      },
    );
    (async () => {
      const now = Date.now();
      if (cachedSitesEntry && cachedSitesEntry.expireAt > now) {
        await Promise.resolve();
        if (cancelled) return;
        const list = cachedSitesEntry.data;
        setSites(list);
        const preferred =
          list.find((s) => s.name.includes('爱奇艺'))?.key ||
          list[0]?.key ||
          '';
        setActiveSourceKey((prev) => prev || preferred);
        return;
      }

      try {
        // 与片源库口径一致：仅展示分类能力核验通过的站点
        const res = await fetch(
          '/api/source-browser/sites?includeCategories=1',
        );
        if (!res.ok) throw new Error('sites');
        const data = await res.json();
        if (cancelled) return;
        const list: SourceSite[] = Array.isArray(data.sources)
          ? data.sources
          : [];
        if (list.length > 0) {
          cachedSitesEntry = {
            data: list,
            expireAt: Date.now() + PANEL_CACHE_TTL_MS,
          };
        }
        setSites(list);
        // 默认选中爱奇艺，缺失时回退第一个站点
        const preferred =
          list.find((s) => s.name.includes('爱奇艺'))?.key ||
          list[0]?.key ||
          '';
        setActiveSourceKey((prev) => prev || preferred);
        if (list.length === 0) setSitesFailed(true);
      } catch {
        if (!cancelled) {
          setSites([]);
          setSitesFailed(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [open]);

  // 站点变化时拉取对应分类（命中短期缓存则零网络开销）
  useEffect(() => {
    if (!open || !activeSourceKey) return;
    categoriesAbortRef.current?.abort();

    const controller = new AbortController();
    categoriesAbortRef.current = controller;

    const cached = cachedCategoriesMap.get(activeSourceKey);
    if (cached && cached.expireAt > Date.now()) {
      Promise.resolve().then(() => {
        if (controller.signal.aborted) return;
        setCategoryState({
          sourceKey: activeSourceKey,
          items: cached.data,
          failed: false,
        });
      });
      return () => controller.abort();
    }

    fetch(
      `/api/source-browser/categories?source=${encodeURIComponent(
        activeSourceKey,
      )}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!res.ok) throw new Error('categories');
        return res.json();
      })
      .then((data) => {
        const list: SourceCategory[] = Array.isArray(data.categories)
          ? data.categories
          : [];
        if (controller.signal.aborted) return;
        cachedCategoriesMap.set(activeSourceKey, {
          data: list,
          expireAt: Date.now() + PANEL_CACHE_TTL_MS,
        });
        setCategoryState({
          sourceKey: activeSourceKey,
          items: list,
          failed: false,
        });
      })
      .catch((err: unknown) => {
        if (
          (err as Error)?.name !== 'AbortError' &&
          !controller.signal.aborted
        ) {
          setCategoryState({
            sourceKey: activeSourceKey,
            items: [],
            failed: true,
          });
        }
      });
    return () => controller.abort();
  }, [open, activeSourceKey]);

  // 卸载时中止未完成请求（读取最新 ref，避免挂载时捕获 null）
  useEffect(() => {
    return () => {
      categoriesAbortRef.current?.abort();
    };
  }, []);

  const clearHistory = async () => {
    try {
      await clearSearchHistory();
      setHistory([]);
    } catch {
      // 静默失败
    }
  };

  // 点击分类：带 source + type_id 参数跳转片源库，选中点击到的选项
  const goCategory = (typeId: string | number) => {
    onClose();
    router.push(
      `/source-browser?source=${encodeURIComponent(
        activeSourceKey,
      )}&type_id=${encodeURIComponent(String(typeId))}`,
    );
  };

  const goSourceBrowser = () => {
    onClose();
    if (activeSourceKey) {
      router.push(
        `/source-browser?source=${encodeURIComponent(activeSourceKey)}`,
      );
    } else {
      router.push('/source-browser');
    }
  };

  if (!open) return null;

  const pillBase =
    'shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm transition-colors';

  return (
    <div
      className='absolute left-1/2 top-full z-[600] mt-2 w-[640px] max-w-[calc(100vw-3rem)] -translate-x-1/2 rounded-2xl border border-[#e5e8ee] bg-[#ffffff] shadow-2xl shadow-black/10 dark:border-[#3a3d44] dark:bg-[#1c1d1f] dark:shadow-black/50'
      role='dialog'
      aria-label='搜索筛选面板'
    >
      <div className='max-h-[calc(100vh-7rem)] overflow-y-auto scrollbar-hide rounded-2xl'>
        {/* 搜索历史 */}
        <div className='px-5 pt-4 pb-3'>
          <div className='mb-2.5 flex items-center justify-between'>
            <span className='text-sm font-semibold text-[#111214] dark:text-[#f5f7fc]'>
              搜索历史
            </span>
            {history.length > 0 && (
              <button
                type='button'
                onClick={clearHistory}
                title='清空搜索历史'
                aria-label='清空搜索历史'
                className='flex h-7 w-7 items-center justify-center rounded-md text-[#9aa0ab] transition-colors hover:bg-[#eef0f4] hover:text-[#009940] dark:hover:bg-[#292c33] dark:hover:text-[#00d157]'
              >
                <Trash2 className='h-4 w-4' />
              </button>
            )}
          </div>

          {history.length > 0 ? (
            <div className='flex flex-wrap gap-2'>
              {history.map((word) => (
                <button
                  key={word}
                  type='button'
                  onClick={() => {
                    onClose();
                    navigateToSearchQuery(word, router);
                  }}
                  className='max-w-[220px] truncate rounded-md bg-[#eef0f4] px-3 py-1.5 text-sm text-[#5c626c] transition-colors hover:bg-[#e6f9ef] hover:text-[#009940] dark:bg-[#232426] dark:text-[#9aa0ab] dark:hover:bg-[#172e25] dark:hover:text-[#57e07a]'
                >
                  {word}
                </button>
              ))}
            </div>
          ) : (
            <p className='py-1 text-sm text-[#9aa0ab] dark:text-[#6b727c]'>
              暂无搜索历史
            </p>
          )}
        </div>

        <div className='mx-5 h-px bg-[#eef0f4] dark:bg-[#292c33]' />

        {/* 筛选区（爱奇艺筛选面板式：站点 / 分类 两行页签） */}
        <div className='space-y-4 px-5 pb-4 pt-3'>
          {sites.length === 0 ? (
            <p className='py-6 text-center text-sm text-[#9aa0ab] dark:text-[#6b727c]'>
              {sitesFailed
                ? '片源站点加载失败，请稍后重试'
                : '正在加载片源站点…'}
            </p>
          ) : (
            <>
              {/* 站点行：片源库能力核验后的来源站，默认爱奇艺 */}
              <div>
                <div className='mb-2 flex items-center gap-1.5 text-sm font-semibold text-[#111214] dark:text-[#f5f7fc]'>
                  <Server className='h-4 w-4 text-[#009940] dark:text-[#00d157]' />
                  站点
                </div>
                <div className='flex flex-wrap gap-2'>
                  {sites.map((s) => {
                    const isActive = s.key === activeSourceKey;
                    return (
                      <button
                        key={s.key}
                        type='button'
                        onClick={() => setActiveSourceKey(s.key)}
                        className={`${pillBase} ${
                          isActive
                            ? 'bg-[#009940]/10 font-medium text-[#009940] dark:bg-[#00d157]/10 dark:text-[#00d157]'
                            : 'bg-[#eef0f4] text-[#5c626c] hover:bg-[#e6f9ef] hover:text-[#009940] dark:bg-[#232426] dark:text-[#9aa0ab] dark:hover:bg-[#172e25] dark:hover:text-[#57e07a]'
                        }`}
                      >
                        {s.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 分类行：当前站点的分类，点击带参数跳转片源库 */}
              <div>
                <div className='mb-2 flex items-center gap-1.5 text-sm font-semibold text-[#111214] dark:text-[#f5f7fc]'>
                  <LayoutGrid className='h-4 w-4 text-[#009940] dark:text-[#00d157]' />
                  分类
                </div>
                <div className='flex flex-wrap gap-2'>
                  {categoriesLoading ? (
                    <div className='flex items-center gap-2 py-1'>
                      {Array.from({ length: 8 }).map((_, i) => (
                        <div
                          key={i}
                          className='h-7 w-16 animate-pulse rounded-full bg-[#eef0f4] dark:bg-[#232426]'
                        />
                      ))}
                    </div>
                  ) : categoriesFailed ? (
                    <p className='py-1 text-sm text-[#9aa0ab] dark:text-[#6b727c]'>
                      分类加载失败，请稍后重试
                    </p>
                  ) : categories.length === 0 ? (
                    <p className='py-1 text-sm text-[#9aa0ab] dark:text-[#6b727c]'>
                      当前站点暂无分类
                    </p>
                  ) : (
                    categories.map((c) => (
                      <button
                        key={String(c.type_id)}
                        type='button'
                        onClick={() => goCategory(c.type_id)}
                        className={`${pillBase} bg-[#eef0f4] text-[#5c626c] hover:bg-[#e6f9ef] hover:text-[#009940] dark:bg-[#232426] dark:text-[#9aa0ab] dark:hover:bg-[#172e25] dark:hover:text-[#57e07a]`}
                      >
                        {c.type_name}
                      </button>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* 底部入口：查看全部筛选（直达片源库） */}
        <div className='border-t border-[#eef0f4] px-5 py-2.5 dark:border-[#292c33]'>
          <button
            type='button'
            onClick={goSourceBrowser}
            className='mx-auto flex items-center gap-1 rounded-md px-3 py-1.5 text-sm text-[#5c626c] transition-colors hover:text-[#009940] dark:text-[#9aa0ab] dark:hover:text-[#00d157]'
          >
            查看全部筛选
            <ChevronRight className='h-4 w-4' />
          </button>
        </div>
      </div>
    </div>
  );
}
