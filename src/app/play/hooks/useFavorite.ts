import { useCallback, useEffect, useRef, useState } from 'react';

import {
  deleteFavorite,
  generateStorageKey,
  isFavorited,
  saveFavorite,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import type { Favorite, SearchResult } from '@/lib/types';

export type ToggleFavoriteOutcome = 'favorited' | 'unfavorited' | null;

interface UseFavoriteOptions {
  currentSource: string;
  currentId: string;
  videoTitle: string;
  detail: SearchResult | null;
  searchTitle: string;
  /** 访客或首屏加载阶段可关闭收藏状态查询，避免无效请求 */
  enabled?: boolean;
}

export const useFavorite = ({
  currentSource,
  currentId,
  videoTitle,
  detail,
  searchTitle,
  enabled = true,
}: UseFavoriteOptions) => {
  const targetKey =
    enabled && currentSource && currentId
      ? generateStorageKey(currentSource, currentId)
      : '';
  const [favoriteState, setFavoriteState] = useState<{
    key: string;
    favorited: boolean;
  }>({ key: '', favorited: false });
  const favorited =
    Boolean(targetKey) &&
    favoriteState.key === targetKey &&
    favoriteState.favorited;
  const togglingRef = useRef(false);

  // 检查收藏状态（带取消保护，避免快速换源时旧源异步结果覆盖新源状态）
  useEffect(() => {
    if (!targetKey) {
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const fav = await isFavorited(currentSource, currentId);
        if (!cancelled) {
          setFavoriteState({ key: targetKey, favorited: fav });
        }
      } catch (err) {
        if (!cancelled) {
          console.error('检查收藏状态失败:', err);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentSource, currentId, targetKey]);

  // 监听收藏数据更新事件
  useEffect(() => {
    if (!targetKey) return;

    const unsubscribe = subscribeToDataUpdates<Record<string, Favorite>>(
      'favoritesUpdated',
      (favorites) => {
        const isFav = !!favorites[targetKey];
        setFavoriteState({ key: targetKey, favorited: isFav });
      },
    );

    return unsubscribe;
  }, [targetKey]);

  // 切换收藏（防连点重入，并返回真实落库结果供埋点对齐）
  const handleToggleFavorite =
    useCallback(async (): Promise<ToggleFavoriteOutcome> => {
      if (
        togglingRef.current ||
        !videoTitle ||
        !detail ||
        !currentSource ||
        !currentId
      ) {
        return null;
      }

      const key = generateStorageKey(currentSource, currentId);
      togglingRef.current = true;
      try {
        if (favorited) {
          await deleteFavorite(currentSource, currentId);
          setFavoriteState({ key, favorited: false });
          return 'unfavorited';
        }

        await saveFavorite(currentSource, currentId, {
          title: videoTitle,
          source_name: detail?.source_name || '',
          year: detail?.year,
          cover: detail?.poster || '',
          total_episodes: detail?.episodes.length || 1,
          save_time: Date.now(),
          search_title: searchTitle,
        });
        setFavoriteState({ key, favorited: true });
        return 'favorited';
      } catch (err) {
        console.error('切换收藏失败:', err);
        return null;
      } finally {
        togglingRef.current = false;
      }
    }, [currentId, currentSource, detail, favorited, searchTitle, videoTitle]);

  return {
    favorited,
    handleToggleFavorite,
  };
};
