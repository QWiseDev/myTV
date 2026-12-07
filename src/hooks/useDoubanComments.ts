'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { getDoubanComments } from '@/lib/douban.client';
import type { DoubanComment } from '@/lib/types';

const PAGE_SIZE = 20;

export function useDoubanComments(id: string) {
  const isValidId = /^\d+$/.test(id) && id !== '0';
  const [prevId, setPrevId] = useState(id);
  const [comments, setComments] = useState<DoubanComment[]>([]);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [settledId, setSettledId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const cursorRef = useRef(0);
  const generationRef = useRef(0);
  const busyRef = useRef(false);

  if (prevId !== id) {
    setPrevId(id);
    setComments([]);
    setHasMore(false);
    setError(null);
    setIsLoadingMore(false);
  }

  const fetchCommentsPage = useCallback(
    async (targetId: string, start: number, generation: number) => {
      try {
        const result = await getDoubanComments({
          id: targetId,
          start,
          limit: PAGE_SIZE,
        });
        if (generation !== generationRef.current) return;
        if (result.code !== 200 || !result.data) {
          throw new Error('加载短评失败，请稍后重试');
        }
        const data = result.data;
        const next = data.nextStart ?? start + data.comments.length;
        setComments((previous) => {
          const all =
            start === 0 ? data.comments : [...previous, ...data.comments];
          const seen = new Set<string>();
          return all.filter((comment) => {
            const key =
              comment.id ||
              JSON.stringify([comment.user_id, comment.time, comment.content]);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        });
        cursorRef.current = next;
        setHasMore(
          next > start && (data.hasMore ?? data.comments.length >= PAGE_SIZE),
        );
      } catch {
        if (generation === generationRef.current)
          setError('加载短评失败，请稍后重试');
      } finally {
        if (generation === generationRef.current) {
          busyRef.current = false;
          setSettledId(targetId);
          setIsLoadingMore(false);
        }
      }
    },
    [],
  );

  const loadMore = useCallback(async () => {
    if (!isValidId || busyRef.current) return;
    const generation = generationRef.current;
    const start = cursorRef.current;
    busyRef.current = true;
    setIsLoadingMore(true);
    setError(null);
    await fetchCommentsPage(id, start, generation);
  }, [fetchCommentsPage, id, isValidId]);

  useEffect(() => {
    const generation = ++generationRef.current;
    cursorRef.current = 0;
    busyRef.current = false;
    if (isValidId) {
      busyRef.current = true;
      void fetchCommentsPage(id, 0, generation);
    }
    return () => {
      generationRef.current = generation + 1;
    };
  }, [fetchCommentsPage, id, isValidId]);

  const loading = isLoadingMore || (isValidId && settledId !== id);

  return { comments, loading, error, hasMore, loadMore };
}
