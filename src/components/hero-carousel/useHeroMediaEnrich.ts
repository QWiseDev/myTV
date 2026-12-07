'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  fetchDoubanTrailer,
  peekCachedDoubanTrailer,
} from '@/lib/douban-trailer.client';
import type { TMDBHeroInfo } from '@/lib/tmdb.client';
import {
  fetchTMDBHeroInfoBatch,
  peekCachedTMDBHeroInfo,
} from '@/lib/tmdb-hero.client';

import type { HeroSlide } from './types';

interface UseHeroMediaEnrichOptions {
  slides: HeroSlide[];
  deferEnrich: boolean;
  enableTrailer: boolean;
  reducedMotion: boolean;
}

/**
 * 首页轮播多媒体增强 Hook：
 * - 批量拉取 TMDB 横图与简介（已预热 backdrop 的帧跳过请求）；
 * - 3 个一组分批预取豆瓣预告片地址（命中缓存或 reducedMotion 时跳过）。
 */
export function useHeroMediaEnrich({
  slides,
  deferEnrich,
  enableTrailer,
  reducedMotion,
}: UseHeroMediaEnrichOptions) {
  const [infoByTitle, setInfoByTitle] = useState<Record<string, TMDBHeroInfo>>(
    {},
  );
  const [trailerByDoubanId, setTrailerByDoubanId] = useState<
    Record<number, string | null>
  >({});
  const fetchedTitlesRef = useRef(new Set<string>());

  const backdropLookupSignature = useMemo(() => {
    const seen = new Set<string>();
    const entries: string[] = [];
    for (const slide of slides) {
      if (slide.backdrop) continue;
      const title = slide.title.trim();
      if (!title || seen.has(title)) {
        continue;
      }
      seen.add(title);
      entries.push(
        `${title}\t${slide.year?.trim() || ''}\t${slide.doubanId || ''}`,
      );
    }
    return entries.join('\n');
  }, [slides]);

  useEffect(() => {
    if (typeof fetch === 'undefined' || deferEnrich) return;
    if (!backdropLookupSignature) return;

    const lookupItems = backdropLookupSignature.split('\n').map((line) => {
      const [title, year, rawDoubanId] = line.split('\t');
      return {
        title,
        year,
        doubanId: rawDoubanId ? Number(rawDoubanId) : undefined,
      };
    });

    const uncachedItems: Array<{
      title: string;
      year?: string;
      doubanId?: number;
    }> = [];
    for (const item of lookupItems) {
      if (fetchedTitlesRef.current.has(item.title)) {
        continue;
      }
      const cached = peekCachedTMDBHeroInfo(item.title, item.year);
      if (cached !== undefined) {
        fetchedTitlesRef.current.add(item.title);
      } else {
        uncachedItems.push(item);
      }
    }

    if (uncachedItems.length === 0) return;

    const controller = new AbortController();
    fetchTMDBHeroInfoBatch(uncachedItems, controller.signal)
      .then((infoMap) => {
        if (controller.signal.aborted) return;
        for (const item of uncachedItems) {
          if (peekCachedTMDBHeroInfo(item.title, item.year) !== undefined) {
            fetchedTitlesRef.current.add(item.title);
          }
        }
        if (Object.keys(infoMap).length > 0) {
          setInfoByTitle((prev) => ({ ...prev, ...infoMap }));
        }
      })
      .catch(() => {
        // 横图增强失败：保持模糊海报 + 右侧竖版海报卡兜底
      });

    return () => controller.abort();
  }, [backdropLookupSignature, deferEnrich]);

  useEffect(() => {
    if (
      typeof fetch === 'undefined' ||
      reducedMotion ||
      !enableTrailer ||
      deferEnrich
    ) {
      return;
    }
    const doubanIds = Array.from(
      new Set(
        slides
          .map((slide) => slide.doubanId)
          .filter((id): id is number => typeof id === 'number' && id > 0),
      ),
    );
    if (doubanIds.length === 0) return;

    let cancelled = false;
    const resolveChunk = async (chunk: number[]) => {
      await Promise.all(
        chunk.map(async (doubanId) => {
          await fetchDoubanTrailer(doubanId);
          const resolved = peekCachedDoubanTrailer(doubanId);
          if (cancelled || !resolved) return;
          setTrailerByDoubanId((prev) =>
            prev[doubanId] === resolved
              ? prev
              : { ...prev, [doubanId]: resolved },
          );
        }),
      );
    };

    (async () => {
      for (let i = 0; i < doubanIds.length; i += 3) {
        if (cancelled) return;
        await resolveChunk(doubanIds.slice(i, i + 3));
      }
    })().catch(() => {
      // 预取失败：各帧维持静态横图，下次 slides 变化时重试
    });

    return () => {
      cancelled = true;
    };
  }, [slides, reducedMotion, enableTrailer, deferEnrich]);

  const markTrailerFailed = useCallback((doubanId: number) => {
    setTrailerByDoubanId((prev) => ({
      ...prev,
      [doubanId]: null,
    }));
  }, []);

  const mergedInfoByTitle = useMemo(() => {
    let merged: Record<string, TMDBHeroInfo> | null = null;
    for (const slide of slides) {
      if (slide.backdrop) continue;
      const title = slide.title.trim();
      if (!title || infoByTitle[title] || merged?.[title]) continue;
      const cached = peekCachedTMDBHeroInfo(title, slide.year);
      if (cached) {
        merged ??= { ...infoByTitle };
        merged[title] = cached;
      }
    }
    return merged ?? infoByTitle;
  }, [infoByTitle, slides]);

  return {
    infoByTitle: mergedInfoByTitle,
    trailerByDoubanId,
    markTrailerFailed,
  };
}
