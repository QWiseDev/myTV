'use client';

import { useEffect, useRef } from 'react';

import {
  PLAY_STORAGE_KEYS,
  readStorageString,
  removeStorageKey,
  writeStorageString,
} from '@/lib/media/play-storage';

/**
 * 加载自定义去广告规则代码：
 * 优先读 localStorage 缓存立即生效，后台比对 /api/ad-filter 版本号，
 * 版本变化时重新拉取完整规则并回写缓存。
 */
export function useCustomAdFilterCode() {
  const customAdFilterCodeRef = useRef('');

  useEffect(() => {
    let cancelled = false;

    const loadCustomAdFilterCode = async () => {
      try {
        const cachedCode = readStorageString(
          PLAY_STORAGE_KEYS.customAdFilterCode,
        );
        const cachedVersion = readStorageString(
          PLAY_STORAGE_KEYS.customAdFilterVersion,
        );

        if (cachedCode) {
          customAdFilterCodeRef.current = cachedCode;
        }

        const versionResponse = await fetch('/api/ad-filter');
        if (!versionResponse.ok) {
          return;
        }

        const versionPayload = (await versionResponse.json()) as {
          version?: unknown;
        };
        const version =
          typeof versionPayload.version === 'number'
            ? versionPayload.version
            : Number(versionPayload.version) || 0;

        if (cancelled) return;

        if (version <= 0) {
          removeStorageKey(PLAY_STORAGE_KEYS.customAdFilterCode);
          removeStorageKey(PLAY_STORAGE_KEYS.customAdFilterVersion);
          customAdFilterCodeRef.current = '';
          return;
        }

        if (cachedCode && cachedVersion === String(version)) {
          return;
        }

        const fullResponse = await fetch('/api/ad-filter?full=true');
        if (!fullResponse.ok) {
          return;
        }

        const fullPayload = (await fullResponse.json()) as {
          code?: unknown;
        };
        const code =
          typeof fullPayload.code === 'string' ? fullPayload.code : '';

        if (cancelled) return;

        if (code) {
          writeStorageString(PLAY_STORAGE_KEYS.customAdFilterCode, code);
          writeStorageString(
            PLAY_STORAGE_KEYS.customAdFilterVersion,
            String(version),
          );
          customAdFilterCodeRef.current = code;
        } else {
          removeStorageKey(PLAY_STORAGE_KEYS.customAdFilterCode);
          removeStorageKey(PLAY_STORAGE_KEYS.customAdFilterVersion);
          customAdFilterCodeRef.current = '';
        }
      } catch (error) {
        if (process.env.NODE_ENV === 'development') {
          console.warn('加载自定义去广告代码失败:', error);
        }
      }
    };

    void loadCustomAdFilterCode();

    return () => {
      cancelled = true;
    };
  }, []);

  return customAdFilterCodeRef;
}
