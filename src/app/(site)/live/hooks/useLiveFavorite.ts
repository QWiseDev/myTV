import { type MutableRefObject, useEffect, useRef, useState } from 'react';

import {
  deleteFavorite,
  generateStorageKey,
  getAllFavorites,
  saveFavorite,
  subscribeToDataUpdates,
} from '@/lib/db.client';

import type { LiveChannel, LiveSource } from './useLiveSources';

export interface UseLiveFavoriteOptions {
  currentSource: LiveSource | null;
  currentChannel: LiveChannel | null;
  currentSourceRef: MutableRefObject<LiveSource | null>;
  currentChannelRef: MutableRefObject<LiveChannel | null>;
}

/**
 * 直播频道收藏状态管理：初始化查询、跨页同步订阅与乐观切换回滚。
 */
export function useLiveFavorite({
  currentSource,
  currentChannel,
  currentSourceRef,
  currentChannelRef,
}: UseLiveFavoriteOptions) {
  const [favorited, setFavorited] = useState(false);
  const favoritedRef = useRef(false);

  const savedId = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    savedId.current = null;
    if (!currentSource || !currentChannel) return;
    const source = 'live_' + currentSource.key;
    const id = 'live_' + currentChannel.id;
    const prefix = generateStorageKey(
      source,
      'live_' + currentSource.key + '-',
    );
    const update = (favorites: Record<string, unknown>) => {
      if (!active) return;
      const legacy = Object.entries(favorites).find(
        ([key, value]) =>
          key.startsWith(prefix) &&
          /^\d+$/.test(key.slice(prefix.length)) &&
          (value as { title?: string } | null)?.title === currentChannel.name,
      );
      savedId.current = favorites[generateStorageKey(source, id)]
        ? id
        : (legacy?.[0].slice(source.length + 1) ?? null);
      favoritedRef.current = Boolean(savedId.current);
      setFavorited(favoritedRef.current);
    };
    const unsubscribe = subscribeToDataUpdates('favoritesUpdated', update);
    void getAllFavorites()
      .then(update)
      .catch((error) => console.error('检查收藏状态失败:', error));
    return () => {
      active = false;
      unsubscribe();
    };
  }, [currentSource, currentChannel]);

  // 切换收藏
  const handleToggleFavorite = async () => {
    if (!currentSourceRef.current || !currentChannelRef.current) return;

    try {
      const currentFavorited = favoritedRef.current;
      const newFavorited = !currentFavorited;

      setFavorited(newFavorited);
      favoritedRef.current = newFavorited;

      try {
        if (newFavorited) {
          await saveFavorite(
            `live_${currentSourceRef.current.key}`,
            `live_${currentChannelRef.current.id}`,
            {
              title: currentChannelRef.current.name,
              source_name: currentSourceRef.current.name,
              year: '',
              cover: `/api/proxy/logo?url=${encodeURIComponent(
                currentChannelRef.current.logo,
              )}&source=${currentSourceRef.current.key}`,
              total_episodes: 1,
              save_time: Date.now(),
              search_title: '',
              origin: 'live',
            },
          );
        } else {
          await deleteFavorite(
            `live_${currentSourceRef.current.key}`,
            savedId.current ?? `live_${currentChannelRef.current.id}`,
          );
        }
      } catch (err) {
        console.error('收藏操作失败:', err);
        setFavorited(currentFavorited);
        favoritedRef.current = currentFavorited;
      }
    } catch (err) {
      console.error('切换收藏失败:', err);
    }
  };

  return {
    favorited,
    handleToggleFavorite,
  };
}
