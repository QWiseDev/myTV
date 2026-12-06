'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ClientCache } from '@/lib/client-cache';
import { prefetchPlayTarget } from '@/lib/play-prefetch.client';
import type {
  DoubanItem,
  SearchResult as GlobalSearchResult,
} from '@/lib/types';

import { type BangumiSubject, type Item, toErrorMessage } from '../types';

const isBangumiId = (id: number): boolean =>
  id > 0 && id.toString().length === 6;

export function useSourcePreview(activeSourceKey: string) {
  const router = useRouter();

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<GlobalSearchResult | null>(
    null,
  );
  const [previewItem, setPreviewItem] = useState<Item | null>(null);
  const [previewDouban, setPreviewDouban] = useState<DoubanItem | null>(null);
  const [previewDoubanLoading, setPreviewDoubanLoading] = useState(false);
  const [previewDoubanId, setPreviewDoubanId] = useState<number | null>(null);
  const [previewBangumi, setPreviewBangumi] = useState<BangumiSubject | null>(
    null,
  );
  const [previewBangumiLoading, setPreviewBangumiLoading] = useState(false);
  const [previewSearchPick, setPreviewSearchPick] =
    useState<GlobalSearchResult | null>(null);

  const previewReqIdRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      previewReqIdRef.current += 1;
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
    };
  }, []);

  const fetchDoubanDetails = useCallback(
    async (doubanId: number, signal: AbortSignal, isCurrent: () => boolean) => {
      try {
        setPreviewDoubanLoading(true);
        setPreviewDouban(null);
        const keyRaw = `douban-details-id=${doubanId}`;
        // 1) 先查缓存（与全站一致的 ClientCache）
        const cached = (await ClientCache.get(keyRaw)) as DoubanItem | null;
        if (!isCurrent() || signal.aborted) return;
        if (cached) {
          setPreviewDouban(cached);
          return;
        }

        // 2) 缓存未命中，回源请求 /api/douban/details
        const fallback = await fetch(
          `/api/douban/details?id=${encodeURIComponent(String(doubanId))}`,
          { signal },
        );
        if (!isCurrent() || signal.aborted) return;
        if (fallback.ok) {
          const dbData = (await fallback.json()) as
            | { code: number; message: string; data?: DoubanItem }
            | DoubanItem;
          if (!isCurrent() || signal.aborted) return;
          const normalized =
            (dbData as { data?: DoubanItem }).data || (dbData as DoubanItem);
          setPreviewDouban(normalized);
          // 3) 回写缓存（4小时）
          try {
            await ClientCache.set(keyRaw, normalized, 14400);
          } catch (err) {
            void err; // ignore cache write failure
          }
        } else {
          setPreviewDouban(null);
        }
      } catch {
        // ignore
      } finally {
        if (isCurrent()) {
          setPreviewDoubanLoading(false);
        }
      }
    },
    [],
  );

  const fetchBangumiDetails = useCallback(
    async (
      bangumiId: number,
      signal: AbortSignal,
      isCurrent: () => boolean,
    ) => {
      try {
        setPreviewBangumiLoading(true);
        setPreviewBangumi(null);
        const res = await fetch(`https://api.bgm.tv/v0/subjects/${bangumiId}`, {
          signal,
        });
        if (!isCurrent() || signal.aborted) return;
        if (res.ok) {
          const data = (await res.json()) as BangumiSubject;
          if (!isCurrent() || signal.aborted) return;
          setPreviewBangumi(data);
        }
      } catch {
        // ignore
      } finally {
        if (isCurrent()) {
          setPreviewBangumiLoading(false);
        }
      }
    },
    [],
  );

  const openPreview = useCallback(
    async (item: Item) => {
      previewAbortRef.current?.abort();
      const controller = new AbortController();
      previewAbortRef.current = controller;
      const reqId = ++previewReqIdRef.current;
      const isCurrent = () =>
        previewReqIdRef.current === reqId && !controller.signal.aborted;

      setPreviewItem(item);
      setPreviewOpen(true);
      setPreviewLoading(true);
      setPreviewError(null);
      setPreviewData(null);
      setPreviewDouban(null);
      setPreviewDoubanId(null);
      setPreviewBangumi(null);
      setPreviewSearchPick(null);
      try {
        const res = await fetch(
          `/api/detail?source=${encodeURIComponent(
            activeSourceKey,
          )}&id=${encodeURIComponent(item.id)}`,
          { signal: controller.signal },
        );
        if (!isCurrent()) return;
        if (!res.ok) throw new Error('获取详情失败');
        const data = (await res.json()) as GlobalSearchResult;
        if (!isCurrent()) return;
        setPreviewData(data);
        // 处理 douban_id：优先 /api/detail，其次通过 /api/search/one 指定站点精确匹配推断
        let dId: number | null = data?.douban_id
          ? Number(data.douban_id)
          : null;
        if (!dId) {
          // 在当前源内精确搜索标题以获取带有 douban_id 的条目
          const normalize = (s: string) =>
            (s || '').replace(/\s+/g, '').toLowerCase();
          const variants = Array.from(
            new Set([item.title, (item.title || '').replace(/\s+/g, '')]),
          ).filter(Boolean) as string[];

          for (const v of variants) {
            if (!isCurrent()) return;
            try {
              const searchRes = await fetch(
                `/api/search/one?resourceId=${encodeURIComponent(
                  activeSourceKey,
                )}&q=${encodeURIComponent(v)}`,
                { signal: controller.signal },
              );
              if (!isCurrent()) return;
              if (!searchRes.ok) continue;
              const payload = (await searchRes.json()) as {
                results?: GlobalSearchResult[];
              };
              if (!isCurrent()) return;
              const list: GlobalSearchResult[] = payload.results || [];
              // 优先标题+年份匹配
              const tNorm = normalize(item.title);
              const matchStrict = list.find(
                (r) =>
                  normalize(r.title) === tNorm &&
                  (!item.year ||
                    (r.year &&
                      String(r.year).toLowerCase() ===
                        String(item.year).toLowerCase())) &&
                  r.douban_id,
              );
              const matchTitleOnly = list.find(
                (r) => normalize(r.title) === tNorm && r.douban_id,
              );
              const pick = matchStrict || matchTitleOnly || null;
              if (pick && pick.douban_id) {
                dId = Number(pick.douban_id);
                setPreviewSearchPick(pick);
                break;
              }
            } catch {
              // ignore
            }
          }
        }
        if (!isCurrent()) return;
        if (dId && dId > 0) {
          setPreviewDoubanId(dId);
          if (isBangumiId(dId)) {
            await fetchBangumiDetails(dId, controller.signal, isCurrent);
          } else {
            await fetchDoubanDetails(dId, controller.signal, isCurrent);
          }
        }
      } catch (e: unknown) {
        if (!isCurrent()) return;
        setPreviewError(toErrorMessage(e, '获取详情失败'));
      } finally {
        if (previewReqIdRef.current === reqId) {
          setPreviewLoading(false);
        }
      }
    },
    [activeSourceKey, fetchBangumiDetails, fetchDoubanDetails],
  );

  const closePreview = useCallback(() => {
    previewReqIdRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreviewOpen(false);
  }, []);

  const goPlay = useCallback(
    (item: Item) => {
      const params = new URLSearchParams();
      params.set('source', activeSourceKey);
      params.set('id', item.id);
      const mergedTitle = (previewData?.title || item.title || '').toString();
      const mergedYear = (previewData?.year || item.year || '').toString();
      if (mergedTitle) params.set('title', mergedTitle);
      if (mergedYear) params.set('year', mergedYear);
      if (previewDoubanId) params.set('douban_id', String(previewDoubanId));
      const targetUrl = `/play?${params.toString()}`;
      prefetchPlayTarget(targetUrl);
      router.push(targetUrl);
    },
    [activeSourceKey, previewData, previewDoubanId, router],
  );

  return useMemo(
    () => ({
      previewOpen,
      previewLoading,
      previewError,
      previewData,
      previewItem,
      previewDouban,
      previewDoubanLoading,
      previewBangumi,
      previewBangumiLoading,
      previewSearchPick,
      openPreview,
      closePreview,
      goPlay,
    }),
    [
      previewOpen,
      previewLoading,
      previewError,
      previewData,
      previewItem,
      previewDouban,
      previewDoubanLoading,
      previewBangumi,
      previewBangumiLoading,
      previewSearchPick,
      openPreview,
      closePreview,
      goPlay,
    ],
  );
}
