import { useEffect, useLayoutEffect, useState } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { DELAYS } from '@/lib/constants/home';
import { AUTH_STATE_CHANGED_EVENT } from '@/lib/login-modal';

// 服务端渲染时 useLayoutEffect 会告警，退回 useEffect
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const STATUS_INVALIDATED_EVENT = 'ai-recommend-status-invalidated';
const AI_STATUS_CACHE_KEY = 'home_ai_status_cache_v1';
const AI_STATUS_ENABLED_CACHE_TTL = 5 * 60 * 1000;
const AI_STATUS_DISABLED_CACHE_TTL = 2 * 60 * 1000;

interface CachedAiStatus {
  enabled: boolean;
  timestamp: number;
  authKey?: string;
}

function getCurrentAuthKey(): string {
  return getAuthInfoFromBrowserCookie()?.username || 'anonymous';
}

function readCachedAiStatus(currentAuthKey: string) {
  try {
    const cached = localStorage.getItem(AI_STATUS_CACHE_KEY);
    if (!cached) return null;

    const parsed = JSON.parse(cached) as Partial<CachedAiStatus>;
    if (
      typeof parsed.enabled !== 'boolean' ||
      typeof parsed.timestamp !== 'number'
    ) {
      return null;
    }

    // 历史未绑定账号的 false 缓存视为失效，避免未登录/旧配置污染已登录态长达 12 小时
    if (!parsed.authKey && !parsed.enabled) {
      return null;
    }
    if (parsed.authKey && parsed.authKey !== currentAuthKey) {
      return null;
    }

    const ttl = parsed.enabled
      ? AI_STATUS_ENABLED_CACHE_TTL
      : AI_STATUS_DISABLED_CACHE_TTL;
    const remainingMs = parsed.timestamp + ttl - Date.now();
    if (remainingMs > 0) {
      return { enabled: parsed.enabled, remainingMs };
    }
  } catch {
    try {
      localStorage.removeItem(AI_STATUS_CACHE_KEY);
    } catch {
      /* 存储不可用时忽略 */
    }
  }

  return null;
}

function cacheAiStatus(enabled: boolean, authKey: string) {
  try {
    localStorage.setItem(
      AI_STATUS_CACHE_KEY,
      JSON.stringify({
        enabled,
        timestamp: Date.now(),
        authKey,
      }),
    );
  } catch {
    /* 隐私模式或配额满时忽略，不影响页面渲染 */
  }
}

export function clearAiRecommendStatusCache() {
  try {
    localStorage.removeItem(AI_STATUS_CACHE_KEY);
    window.dispatchEvent(new Event(STATUS_INVALIDATED_EVENT));
  } catch {
    /* 存储不可用时忽略 */
  }
}

export interface UseAiRecommendStatusOptions {
  /** 是否立即检测（播放页等直接入口跳过首页 2 秒延迟） */
  immediate?: boolean;
  /** 是否启用检测（访客态或无需展示入口的页面传 false 以避免无效请求） */
  enabled?: boolean;
}

export function useAiRecommendStatus(options?: UseAiRecommendStatusOptions) {
  const immediate = options?.immediate ?? false;
  const enabled = options?.enabled ?? true;
  const [aiEnabled, setAiEnabled] = useState(false);
  const [authVersion, setAuthVersion] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined' || !enabled) return undefined;
    const handleAuthChange = () => {
      setAuthVersion((v) => v + 1);
    };
    window.addEventListener(AUTH_STATE_CHANGED_EVENT, handleAuthChange);
    window.addEventListener(STATUS_INVALIDATED_EVENT, handleAuthChange);
    return () => {
      window.removeEventListener(STATUS_INVALIDATED_EVENT, handleAuthChange);
      window.removeEventListener(AUTH_STATE_CHANGED_EVENT, handleAuthChange);
    };
  }, [enabled]);

  // 用 layout effect 在首次绘制前读取本地缓存，避免 AI 按钮晚一帧出现把内容顶下去
  useIsomorphicLayoutEffect(() => {
    if (typeof window === 'undefined') return undefined;

    if (!enabled) {
      setAiEnabled(false);
      return undefined;
    }

    const currentAuthKey = getCurrentAuthKey();
    const cachedAiStatus = readCachedAiStatus(currentAuthKey);
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const checkAIStatus = async () => {
      try {
        const response = await fetch('/api/ai-recommend/status');
        const data = response.ok
          ? await response.json().catch(() => ({ enabled: false }))
          : { enabled: false };
        const enabledResult = response.ok ? Boolean(data.enabled) : false;
        if (cancelled) return;
        setAiEnabled(enabledResult);
        if (response.ok || response.status === 401 || response.status === 403) {
          cacheAiStatus(enabledResult, currentAuthKey);
        }
        timer = setTimeout(
          checkAIStatus,
          enabledResult
            ? AI_STATUS_ENABLED_CACHE_TTL
            : AI_STATUS_DISABLED_CACHE_TTL,
        );
      } catch {
        if (!cancelled) {
          setAiEnabled(false);
          timer = setTimeout(checkAIStatus, AI_STATUS_DISABLED_CACHE_TTL);
        }
      }
    };
    if (cachedAiStatus) {
      setAiEnabled(cachedAiStatus.enabled);
      timer = setTimeout(checkAIStatus, cachedAiStatus.remainingMs);
    } else if (immediate) {
      void checkAIStatus();
    } else {
      timer = setTimeout(checkAIStatus, DELAYS.AI_STATUS_CHECK);
    }
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [immediate, enabled, authVersion]);

  return aiEnabled;
}
