/* eslint-disable @typescript-eslint/no-explicit-any -- 与原搜索页实现逐字一致 */
'use client';

import { useEffect, useState } from 'react';

import { TMDBFilterState } from '@/components/TMDBFilterPanel';

/**
 * TMDB 演员搜索：状态与请求逻辑拆分自搜索页原实现，筛选参数拼装
 * 顺序、code === 200 判断与错误文案原样保留。
 */
export function useTmdbActorSearch(query: string, revision: number) {
  const [tmdbActorResults, setTmdbActorResults] = useState<any[] | null>(null);
  const [tmdbActorLoading, setTmdbActorLoading] = useState(false);
  const [tmdbActorError, setTmdbActorError] = useState<string | null>(null);
  const [tmdbActorType, setTmdbActorType] = useState<'movie' | 'tv'>('movie');

  // TMDB筛选状态
  const [tmdbFilterState, setTmdbFilterState] = useState<TMDBFilterState>({
    startYear: undefined,
    endYear: undefined,
    minRating: undefined,
    maxRating: undefined,
    minPopularity: undefined,
    maxPopularity: undefined,
    minVoteCount: undefined,
    minEpisodeCount: undefined,
    genreIds: [],
    languages: [],
    onlyRated: false,
    sortBy: 'popularity',
    sortOrder: 'desc',
    limit: undefined, // 移除默认限制，显示所有结果
  });

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const { signal } = controller;
    const search = async () => {
      setTmdbActorLoading(true);
      setTmdbActorError(null);
      setTmdbActorResults(null);

      try {
        // 构建筛选参数
        const params = new URLSearchParams({
          actor: query.trim(),
          type: tmdbActorType,
        });

        // 只有设置了limit且大于0时才添加limit参数
        if (tmdbFilterState.limit && tmdbFilterState.limit > 0) {
          params.append('limit', tmdbFilterState.limit.toString());
        }

        // 添加筛选参数
        if (tmdbFilterState.startYear)
          params.append('startYear', tmdbFilterState.startYear.toString());
        if (tmdbFilterState.endYear)
          params.append('endYear', tmdbFilterState.endYear.toString());
        if (tmdbFilterState.minRating)
          params.append('minRating', tmdbFilterState.minRating.toString());
        if (tmdbFilterState.maxRating)
          params.append('maxRating', tmdbFilterState.maxRating.toString());
        if (tmdbFilterState.minPopularity)
          params.append(
            'minPopularity',
            tmdbFilterState.minPopularity.toString(),
          );
        if (tmdbFilterState.maxPopularity)
          params.append(
            'maxPopularity',
            tmdbFilterState.maxPopularity.toString(),
          );
        if (tmdbFilterState.minVoteCount)
          params.append(
            'minVoteCount',
            tmdbFilterState.minVoteCount.toString(),
          );
        if (tmdbFilterState.minEpisodeCount)
          params.append(
            'minEpisodeCount',
            tmdbFilterState.minEpisodeCount.toString(),
          );
        if (tmdbFilterState.genreIds && tmdbFilterState.genreIds.length > 0)
          params.append('genreIds', tmdbFilterState.genreIds.join(','));
        if (tmdbFilterState.languages && tmdbFilterState.languages.length > 0)
          params.append('languages', tmdbFilterState.languages.join(','));
        if (tmdbFilterState.onlyRated) params.append('onlyRated', 'true');
        if (tmdbFilterState.sortBy)
          params.append('sortBy', tmdbFilterState.sortBy);
        if (tmdbFilterState.sortOrder)
          params.append('sortOrder', tmdbFilterState.sortOrder);

        // 调用TMDB API端点
        const response = await fetch(`/api/tmdb/actor?${params.toString()}`, {
          signal,
        });
        const data = await response.json();
        if (signal.aborted) return;

        if (response.ok && data.code === 200) {
          setTmdbActorResults(data.list || []);
        } else {
          setTmdbActorError(data.error || data.message || '搜索演员失败');
        }
      } catch (error: any) {
        if (signal.aborted) return;
        console.error('TMDB演员搜索请求失败:', error);
        setTmdbActorError('搜索演员失败，请稍后重试');
      } finally {
        if (!signal.aborted) setTmdbActorLoading(false);
      }
    };
    void search();
    return () => controller.abort();
  }, [query, revision, tmdbActorType, tmdbFilterState]);

  return {
    tmdbActorResults,
    tmdbActorLoading,
    tmdbActorError,
    tmdbActorType,
    setTmdbActorType,
    tmdbFilterState,
    setTmdbFilterState,
  };
}
