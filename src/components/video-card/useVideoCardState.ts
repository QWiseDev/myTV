'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  deleteFavorite,
  deletePlayRecord,
  generateStorageKey,
  isFavorited,
  saveFavorite,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import type { Favorite } from '@/lib/types';
import { getImageFallbackUrls, processImageUrl } from '@/lib/utils';
import {
  canToggleVideoCardFavorite,
  type FavoriteStatusLoadParams,
  type SearchFavoriteStatusParams,
  shouldCheckSearchFavoriteStatus,
  shouldLoadVideoCardFavoriteStatus,
  shouldUseUnoptimizedImage,
} from '@/lib/video-card-utils';

let imageProxyVersion = 0;
const imageProxyListeners = new Set<() => void>();
let detachImageProxyListeners: (() => void) | null = null;

function notifyImageProxyChange() {
  imageProxyVersion += 1;
  imageProxyListeners.forEach((listener) => listener());
}

function subscribeImageProxyVersion(listener: () => void) {
  imageProxyListeners.add(listener);

  if (!detachImageProxyListeners) {
    const handleStorageChange = (event: StorageEvent) => {
      if (
        event.key === 'doubanImageProxyType' ||
        event.key === 'doubanImageProxyUrl'
      ) {
        notifyImageProxyChange();
      }
    };

    window.addEventListener('doubanImageProxyChanged', notifyImageProxyChange);
    window.addEventListener('storage', handleStorageChange);
    detachImageProxyListeners = () => {
      window.removeEventListener(
        'doubanImageProxyChanged',
        notifyImageProxyChange,
      );
      window.removeEventListener('storage', handleStorageChange);
    };
  }

  return () => {
    imageProxyListeners.delete(listener);
    if (imageProxyListeners.size === 0 && detachImageProxyListeners) {
      detachImageProxyListeners();
      detachImageProxyListeners = null;
    }
  };
}

function useImageProxyVersion() {
  return useSyncExternalStore(
    subscribeImageProxyVersion,
    () => imageProxyVersion,
    () => 0,
  );
}

function scheduleFavoriteStatusFetch(fetchFavoriteStatus: () => void) {
  let delayTimer: ReturnType<typeof setTimeout> | null = null;
  let idleCallbackId: number | null = null;

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    idleCallbackId = (
      window as Window & {
        requestIdleCallback: (
          callback: IdleRequestCallback,
          options?: IdleRequestOptions,
        ) => number;
      }
    ).requestIdleCallback(
      () => {
        delayTimer = setTimeout(fetchFavoriteStatus, 300);
      },
      { timeout: 1200 },
    );
  } else {
    delayTimer = setTimeout(fetchFavoriteStatus, 400);
  }

  return () => {
    if (delayTimer) {
      clearTimeout(delayTimer);
    }

    if (
      typeof window !== 'undefined' &&
      idleCallbackId !== null &&
      'cancelIdleCallback' in window
    ) {
      (
        window as Window & {
          cancelIdleCallback: (handle: number) => void;
        }
      ).cancelIdleCallback(idleCallbackId);
    }
  };
}

type FavoriteUpdatePayload = Record<string, Favorite | undefined>;
type FavoriteUpdateListener = (favorites: FavoriteUpdatePayload) => void;

const favoriteUpdateListeners = new Set<FavoriteUpdateListener>();
let detachFavoriteUpdateListener: (() => void) | null = null;

function subscribeToFavoriteUpdates(listener: FavoriteUpdateListener) {
  favoriteUpdateListeners.add(listener);

  if (!detachFavoriteUpdateListener) {
    detachFavoriteUpdateListener =
      subscribeToDataUpdates<FavoriteUpdatePayload>(
        'favoritesUpdated',
        (favorites) => {
          favoriteUpdateListeners.forEach((currentListener) => {
            try {
              currentListener(favorites);
            } catch (error) {
              console.error('处理收藏更新失败:', error);
            }
          });
        },
      );
  }

  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    favoriteUpdateListeners.delete(listener);

    if (favoriteUpdateListeners.size === 0 && detachFavoriteUpdateListener) {
      detachFavoriteUpdateListener();
      detachFavoriteUpdateListener = null;
    }
  };
}

export function useVideoCardFavoriteStatus({
  from,
  source,
  id,
}: FavoriteStatusLoadParams): [
  boolean,
  React.Dispatch<React.SetStateAction<boolean>>,
] {
  const [favorited, setFavorited] = useState(
    from === 'favorite' && Boolean(source) && Boolean(id),
  );
  const favoriteRevisionRef = useRef(0);
  const updateFavorited = useCallback<
    React.Dispatch<React.SetStateAction<boolean>>
  >((nextFavorited) => {
    favoriteRevisionRef.current += 1;
    setFavorited(nextFavorited);
  }, []);

  useEffect(() => {
    const favoriteStatusParams = {
      from,
      source,
      id,
    };

    if (!shouldLoadVideoCardFavoriteStatus(favoriteStatusParams)) {
      return;
    }
    const { source: favoriteSource, id: favoriteId } = favoriteStatusParams;

    let cancelled = false;
    const requestRevision = ++favoriteRevisionRef.current;

    const fetchFavoriteStatus = async () => {
      try {
        const fav = await isFavorited(favoriteSource, favoriteId);
        if (!cancelled && favoriteRevisionRef.current === requestRevision) {
          setFavorited(fav);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('检查收藏状态失败:', err);
        }
      }
    };

    const cancelFavoriteStatusFetch = scheduleFavoriteStatusFetch(() => {
      void fetchFavoriteStatus();
    });

    const storageKey = generateStorageKey(favoriteSource, favoriteId);
    const unsubscribe = subscribeToFavoriteUpdates((newFavorites) => {
      const isNowFavorited = !!newFavorites[storageKey];
      updateFavorited(isNowFavorited);
    });

    return () => {
      cancelled = true;
      favoriteRevisionRef.current += 1;
      cancelFavoriteStatusFetch();
      unsubscribe();
    };
  }, [from, id, source, updateFavorited]);

  return [favorited, updateFavorited];
}

export function useVideoCardSearchFavoriteStatus({
  from,
  isAggregate,
  source,
  id,
}: Omit<SearchFavoriteStatusParams, 'searchFavorited'>) {
  const [searchFavorited, setSearchFavorited] = useState<boolean | null>(null);

  const checkSearchFavoriteStatus = useCallback(async () => {
    const searchFavoriteStatusParams = {
      from,
      isAggregate,
      source,
      id,
      searchFavorited,
    };

    if (!shouldCheckSearchFavoriteStatus(searchFavoriteStatusParams)) {
      return;
    }

    if (!source || !id) {
      return;
    }

    try {
      const fav = await isFavorited(source, id);
      setSearchFavorited(fav);
    } catch {
      setSearchFavorited(false);
    }
  }, [from, isAggregate, source, id, searchFavorited]);

  return {
    searchFavorited,
    setSearchFavorited,
    checkSearchFavoriteStatus,
  };
}

export function useVideoCardImageState(poster: string) {
  const imageProxyVersion = useImageProxyVersion();
  const imageStateKey = `${poster}\u0000${imageProxyVersion}`;
  const [prevImageStateKey, setPrevImageStateKey] = useState(imageStateKey);
  const [isLoading, setIsLoading] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageFallbackIndex, setImageFallbackIndex] = useState(0);
  if (prevImageStateKey !== imageStateKey) {
    setPrevImageStateKey(imageStateKey);
    setImageFallbackIndex(0);
    setImageLoaded(false);
    setIsLoading(false);
  }
  const imageFallbackUrls = useMemo(() => {
    void imageProxyVersion;
    return getImageFallbackUrls(poster);
  }, [poster, imageProxyVersion]);
  const imageSrc =
    imageFallbackUrls[imageFallbackIndex] || processImageUrl(poster);
  const useUnoptimizedImage = shouldUseUnoptimizedImage(imageSrc);

  const handleImageLoad = useCallback(() => {
    setIsLoading(true);
    setImageLoaded(true);
  }, []);

  const handleImageError = useCallback(
    (e: React.SyntheticEvent<HTMLImageElement>) => {
      e.currentTarget.dataset.failedSrc = imageSrc;
      if (imageFallbackIndex < imageFallbackUrls.length - 1) {
        setImageLoaded(false);
        setImageFallbackIndex((index) => index + 1);
        return;
      }

      setIsLoading(true);
      setImageLoaded(true);
    },
    [imageFallbackIndex, imageFallbackUrls.length, imageSrc],
  );

  return {
    isLoading,
    imageLoaded,
    imageSrc,
    useUnoptimizedImage,
    handleImageLoad,
    handleImageError,
  };
}

interface UseVideoCardMutationsParams {
  from: 'playrecord' | 'favorite' | 'search' | 'douban';
  source?: string;
  id?: string;
  title: string;
  sourceName?: string;
  year?: string;
  poster: string;
  episodes?: number;
  favorited: boolean;
  searchFavorited: boolean | null;
  setFavorited: React.Dispatch<React.SetStateAction<boolean>>;
  setSearchFavorited: React.Dispatch<React.SetStateAction<boolean | null>>;
  onDelete?: () => void | Promise<void>;
}

export function useVideoCardMutations({
  from,
  source,
  id,
  title,
  sourceName,
  year,
  poster,
  episodes,
  favorited,
  searchFavorited,
  setFavorited,
  setSearchFavorited,
  onDelete,
}: UseVideoCardMutationsParams) {
  const cardIdentity = `${from}\u0000${source ?? ''}\u0000${id ?? ''}`;
  const latestCardIdentityRef = useRef(cardIdentity);
  const favoriteMutationsRef = useRef(new Map<string, Promise<void>>());
  const deleteMutationsRef = useRef(new Map<string, Promise<void>>());
  useEffect(() => {
    latestCardIdentityRef.current = cardIdentity;
  }, [cardIdentity]);

  const setCurrentFavoriteState = useCallback(
    (nextFavorited: boolean) => {
      if (from === 'search') {
        setSearchFavorited(nextFavorited);
      } else {
        setFavorited(nextFavorited);
      }
    },
    [from, setFavorited, setSearchFavorited],
  );

  const toggleFavorite = useCallback((): Promise<void> => {
    const favoriteToggleParams = { from, source, id };
    if (!canToggleVideoCardFavorite(favoriteToggleParams)) {
      return Promise.resolve();
    }
    const pendingMutation = favoriteMutationsRef.current.get(cardIdentity);
    if (pendingMutation) return pendingMutation;

    const { source: favoriteSource, id: favoriteId } = favoriteToggleParams;
    const mutationIdentity = cardIdentity;

    const mutation = (async () => {
      try {
        const currentFavorited =
          from === 'search' ? searchFavorited : favorited;

        if (currentFavorited) {
          await deleteFavorite(favoriteSource, favoriteId);
          if (latestCardIdentityRef.current === mutationIdentity) {
            setCurrentFavoriteState(false);
          }
        } else {
          await saveFavorite(favoriteSource, favoriteId, {
            title,
            source_name: sourceName || '',
            year: year || '',
            cover: poster,
            total_episodes: episodes ?? 1,
            save_time: Date.now(),
          });
          if (latestCardIdentityRef.current === mutationIdentity) {
            setCurrentFavoriteState(true);
          }
        }
      } catch {
        // 持久层已触发全局错误提示；业务命令边界在此消费 rejection。
      }
    })();

    favoriteMutationsRef.current.set(mutationIdentity, mutation);
    return mutation.finally(() => {
      if (favoriteMutationsRef.current.get(mutationIdentity) === mutation) {
        favoriteMutationsRef.current.delete(mutationIdentity);
      }
    });
  }, [
    from,
    source,
    id,
    title,
    sourceName,
    year,
    poster,
    episodes,
    favorited,
    searchFavorited,
    setCurrentFavoriteState,
    cardIdentity,
  ]);

  const deleteRecord = useCallback((): Promise<void> => {
    if (from !== 'playrecord' || !source || !id) {
      return Promise.resolve();
    }
    const pendingMutation = deleteMutationsRef.current.get(cardIdentity);
    if (pendingMutation) return pendingMutation;

    const mutationIdentity = cardIdentity;

    const mutation = (async () => {
      try {
        if (onDelete) {
          await onDelete();
          return;
        }

        await deletePlayRecord(source, id);
      } catch {
        // db.client 或上层 onDelete 已负责提示/回滚，避免 React 丢弃的 Promise 继续抛错。
      }
    })();

    deleteMutationsRef.current.set(mutationIdentity, mutation);
    return mutation.finally(() => {
      if (deleteMutationsRef.current.get(mutationIdentity) === mutation) {
        deleteMutationsRef.current.delete(mutationIdentity);
      }
    });
  }, [from, source, id, onDelete, cardIdentity]);

  return {
    toggleFavorite,
    deleteRecord,
  };
}
