import type { MutableRefObject } from 'react';

import {
  type ArtPlayerLike,
  type DanmakuItemLike,
  isDanmakuAbortError,
  renderDanmakuList,
  showDanmakuErrorNotice,
} from './danmakuRuntime';

export interface RunDanmakuLoadOptions {
  getArt: () => ArtPlayerLike | null;
  expectedArt?: ArtPlayerLike | null;
  isEnabled: () => boolean;
  isStillValid: () => boolean;
  loadDanmaku: () => Promise<DanmakuItemLike[]>;
  preserveHidden?: boolean;
  showNotice?: boolean;
  errorLogPrefix: string;
}

/**
 * 统一的外部弹幕加载 → 过期校验 → 渲染 → 错误提示执行器。
 * 收口原先散落在 playerEventBindings / useEpisodeDanmuSync / useDanmuController / useSourceSwitcher 的重复逻辑。
 */
export async function runDanmakuLoadAndRender(
  options: RunDanmakuLoadOptions,
): Promise<boolean> {
  const {
    getArt,
    expectedArt,
    isEnabled,
    isStillValid,
    loadDanmaku,
    preserveHidden = true,
    showNotice = true,
    errorLogPrefix,
  } = options;

  const art = getArt();
  if (
    !art ||
    (expectedArt !== undefined && art !== expectedArt) ||
    !isEnabled() ||
    !isStillValid() ||
    !art.plugins?.artplayerPluginDanmuku
  ) {
    return false;
  }

  const checkAlive = () =>
    isStillValid() &&
    isEnabled() &&
    getArt() === art &&
    (expectedArt === undefined || art === expectedArt);

  try {
    const danmaku = await loadDanmaku();
    if (!checkAlive()) return false;

    renderDanmakuList(art, danmaku, {
      preserveHidden,
      showNotice,
    });
    return true;
  } catch (error) {
    if (!checkAlive()) return false;
    if (isDanmakuAbortError(error)) return false;
    console.error(errorLogPrefix, error);
    showDanmakuErrorNotice(art, error);
    return false;
  }
}

export interface ScheduleDanmakuLoadOptions extends RunDanmakuLoadOptions {
  delayMs: number;
  timerRef?: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  beforeLoad?: (art: ArtPlayerLike) => void;
}

/**
 * 延迟调度一次弹幕加载并渲染，自动清理旧定时器并返回取消函数。
 */
export function scheduleDanmakuLoadTask(
  options: ScheduleDanmakuLoadOptions,
): () => void {
  const { delayMs, timerRef, beforeLoad, ...runOptions } = options;

  if (timerRef?.current) {
    clearTimeout(timerRef.current);
    timerRef.current = null;
  }

  let cancelled = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  timerId = setTimeout(async () => {
    const firedId = timerId;
    timerId = null;
    if (timerRef && timerRef.current === firedId) {
      timerRef.current = null;
    }
    if (cancelled) return;

    const art = runOptions.getArt();
    if (
      art &&
      (runOptions.expectedArt === undefined ||
        art === runOptions.expectedArt) &&
      runOptions.isEnabled() &&
      runOptions.isStillValid()
    ) {
      beforeLoad?.(art);
    }

    await runDanmakuLoadAndRender({
      ...runOptions,
      isStillValid: () => !cancelled && runOptions.isStillValid(),
    });
  }, delayMs);

  if (timerRef) {
    timerRef.current = timerId;
  }

  return () => {
    cancelled = true;
    if (timerId) {
      clearTimeout(timerId);
      if (timerRef && timerRef.current === timerId) {
        timerRef.current = null;
      }
      timerId = null;
    }
  };
}
