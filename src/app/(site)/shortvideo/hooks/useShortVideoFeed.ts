import { useCallback, useEffect, useRef, useState } from 'react';

import {
  CATEGORIES,
  NAV_THROTTLE_MS,
  PRELOAD_AHEAD,
  resolveDirectVideoUrl,
  type VideoItem,
} from '../constants';

export interface UseShortVideoFeedOptions {
  /** 切集前调用（用于暂停当前视频并重置进度条） */
  onBeforeNavigate?: () => void;
  /** 栏目重置时调用（用于重置进度条） */
  onCategoryReset?: () => void;
}

/**
 * 短视频流数据层：栏目切换、直链解析、追加预加载与切集节流导航。
 */
export function useShortVideoFeed({
  onBeforeNavigate,
  onCategoryReset,
}: UseShortVideoFeedOptions = {}) {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState(CATEGORIES[0].id);
  const [prevCategory, setPrevCategory] = useState(selectedCategory);
  const [loadingFirst, setLoadingFirst] = useState(true);
  const [error, setError] = useState<string | null>(null);

  if (prevCategory !== selectedCategory) {
    setPrevCategory(selectedCategory);
    setVideos([]);
    setCurrentIndex(0);
    setError(null);
    setLoadingFirst(true);
  }

  const lastNavTime = useRef(0);
  const categoryEpochRef = useRef(0);
  const fetchSeqRef = useRef(0);
  const activeFetchTokenRef = useRef<number | null>(null);
  const pendingAdvanceRef = useRef(false);
  const selectedCategoryRef = useRef(selectedCategory);
  const videosRef = useRef<VideoItem[]>([]);
  const currentIndexRef = useRef(0);

  const onBeforeNavigateRef = useRef(onBeforeNavigate);
  const onCategoryResetRef = useRef(onCategoryReset);
  useEffect(() => {
    onBeforeNavigateRef.current = onBeforeNavigate;
    onCategoryResetRef.current = onCategoryReset;
  });

  useEffect(() => {
    videosRef.current = videos;
  }, [videos]);

  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  // 单次拉取：前端直接发 HEAD/GET 请求并追踪重定向获取最终视频直链
  const fetchVideoItem = useCallback(
    async (categoryId: string): Promise<VideoItem | null> => {
      const category = CATEGORIES.find((c) => c.id === categoryId);
      if (!category) return null;
      try {
        const videoUrl = await resolveDirectVideoUrl(category.apiUrl);
        return {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          url: videoUrl,
          timestamp: Date.now(),
        };
      } catch (err) {
        console.error('获取短视频失败:', err);
        return null;
      }
    },
    [],
  );

  // 追加式拉取：栏目切换后到达的过期结果直接丢弃
  const fetchMore = useCallback(async (): Promise<VideoItem | null> => {
    const categoryId = selectedCategoryRef.current;
    if (activeFetchTokenRef.current !== null) return null;
    const epoch = categoryEpochRef.current;
    const token = ++fetchSeqRef.current;
    activeFetchTokenRef.current = token;
    try {
      const item = await fetchVideoItem(categoryId);
      if (
        epoch !== categoryEpochRef.current ||
        categoryId !== selectedCategoryRef.current
      ) {
        return null;
      }
      if (!item) {
        if (videosRef.current.length === 0) {
          setError('获取视频失败，请稍后重试');
          setLoadingFirst(false);
        }
        return null;
      }
      setError(null);
      setLoadingFirst(false);
      setVideos((prev) => [...prev, item]);
      // 连播/跳过时若已到列表末尾，取回新视频后自动跳过去
      if (
        pendingAdvanceRef.current &&
        currentIndexRef.current === videosRef.current.length - 1
      ) {
        pendingAdvanceRef.current = false;
        setCurrentIndex(videosRef.current.length);
      }
      return item;
    } finally {
      if (activeFetchTokenRef.current === token) {
        activeFetchTokenRef.current = null;
      }
    }
  }, [fetchVideoItem]);

  // 初始化 / 栏目切换：重置内部游标并重新拉取
  useEffect(() => {
    categoryEpochRef.current += 1;
    selectedCategoryRef.current = selectedCategory;
    pendingAdvanceRef.current = false;
    activeFetchTokenRef.current = null;
    onCategoryResetRef.current?.();
    void fetchMore();
  }, [selectedCategory, fetchMore]);

  // 缓冲不足时预取
  useEffect(() => {
    if (videos.length === 0) return;
    if (videos.length - currentIndex - 1 >= PRELOAD_AHEAD) return;
    fetchMore();
  }, [videos.length, currentIndex, fetchMore]);

  const navigate = useCallback((direction: 1 | -1) => {
    const now = Date.now();
    if (now - lastNavTime.current < NAV_THROTTLE_MS) return;
    const next = currentIndexRef.current + direction;
    if (next < 0 || next >= videosRef.current.length) return;
    lastNavTime.current = now;
    onBeforeNavigateRef.current?.();
    setCurrentIndex(next);
  }, []);

  const goToNext = useCallback(() => navigate(1), [navigate]);
  const goToPrev = useCallback(() => navigate(-1), [navigate]);

  // 「换一个」：有缓冲直接切，没有就先补一条再跳
  const skipToNext = useCallback(() => {
    if (currentIndexRef.current + 1 < videosRef.current.length) {
      goToNext();
      return;
    }
    pendingAdvanceRef.current = true;
    fetchMore();
  }, [goToNext, fetchMore]);

  const retryFetch = useCallback(() => {
    setError(null);
    setLoadingFirst(true);
    fetchMore();
  }, [fetchMore]);

  const currentVideo = videos[currentIndex];
  const prevVideo = currentIndex > 0 ? videos[currentIndex - 1] : undefined;
  const nextVideo =
    currentIndex + 1 < videos.length ? videos[currentIndex + 1] : undefined;

  return {
    videos,
    currentIndex,
    selectedCategory,
    setSelectedCategory,
    currentVideo,
    prevVideo,
    nextVideo,
    loadingFirst,
    error,
    goToNext,
    goToPrev,
    skipToNext,
    retryFetch,
  };
}
