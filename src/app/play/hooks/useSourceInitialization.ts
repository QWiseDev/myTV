'use client';

import { useCallback, useEffect, useRef } from 'react';

import {
  runSourceInitializationPipeline,
  type SourceInitHost,
} from '../utils/sourceInitPipeline';

export type UseSourceInitializationParams = SourceInitHost;

export interface UseSourceInitializationResult {
  loadAvailableSources: () => Promise<boolean>;
}

/**
 * 播放页首屏源初始化 Hook：
 * 仅在路由标识与优选开关变化时触发初始化管道（8 个依赖），
 * 回调与非路由引用通过 latestParamsRef 读取，避免无关渲染中断首轮请求。
 */
export function useSourceInitialization(
  params: UseSourceInitializationParams,
): UseSourceInitializationResult {
  const latestParamsRef = useRef(params);
  latestParamsRef.current = params;

  const latestRequestRef = useRef(0);
  const sourceSearchLoaderRef = useRef<(() => Promise<boolean>) | null>(null);
  const enrichPromiseRef = useRef<Promise<boolean> | null>(null);
  const appliedRouteSignatureRef = useRef<string | null>(null);

  // 异步到达的播放记录兜底字段存 ref：避免 playRecords 晚到时中断首轮请求
  const fallbackTitleRef = useRef(params.fallbackTitle);
  const fallbackCoverRef = useRef(params.fallbackCover);
  const fallbackDoubanIdRef = useRef(params.fallbackDoubanId);
  fallbackTitleRef.current = params.fallbackTitle;
  fallbackCoverRef.current = params.fallbackCover;
  fallbackDoubanIdRef.current = params.fallbackDoubanId;

  const loadAvailableSources = useCallback(async () => {
    if (!sourceSearchLoaderRef.current) {
      return false;
    }
    return sourceSearchLoaderRef.current();
  }, []);

  const {
    currentSource,
    currentId,
    fallbackSource,
    fallbackId,
    videoTitle,
    searchTitle,
    searchType,
    optimizationEnabled,
  } = params;

  useEffect(() => {
    const requestId = ++latestRequestRef.current;
    const isActive = () => latestRequestRef.current === requestId;

    void runSourceInitializationPipeline({
      getHost: () => latestParamsRef.current,
      isActive,
      appliedRouteSignatureRef,
      sourceSearchLoaderRef,
      fallbackTitleRef,
      fallbackCoverRef,
      fallbackDoubanIdRef,
      enrichPromiseRef,
    });

    return () => {
      if (latestRequestRef.current === requestId) {
        latestRequestRef.current += 1;
        sourceSearchLoaderRef.current = null;
      }
    };
  }, [
    currentSource,
    currentId,
    fallbackSource,
    fallbackId,
    videoTitle,
    searchTitle,
    searchType,
    optimizationEnabled,
  ]);

  return { loadAvailableSources };
}
