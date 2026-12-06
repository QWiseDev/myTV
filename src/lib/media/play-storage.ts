/**
 * 播放模块本地持久化存储键与容错读写工具：
 * 集中收敛原本散落在 10+ 个文件中的 localStorage 字符串键与 try/catch 读写逻辑，
 * 避免键名拼写漂移或隐私模式下抛错中断播放流程。
 */

export const PLAY_STORAGE_KEYS = {
  blockAdEnabled: 'enable_blockad',
  optimizationEnabled: 'enableOptimization',
  externalDanmuEnabled: 'enable_external_danmu',
  danmakuVisible: 'danmaku_visible',
  bufferStrategy: 'player_buffer_strategy_v1',
  customAdFilterCode: 'custom_ad_filter_code_cache',
  customAdFilterVersion: 'custom_ad_filter_version_cache',
} as const;

export function readStorageString(key: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorageString(key: string, value: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStorageKey(key: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch {
    /* 存储不可用时忽略 */
  }
}

export function readStorageBoolean(
  key: string,
  fallback: boolean | null = null,
): boolean | null {
  const raw = readStorageString(key);
  if (raw === null) return fallback;
  return raw === 'true';
}

export function writeStorageBoolean(key: string, value: boolean): boolean {
  return writeStorageString(key, String(value));
}

export function readStorageJson<T>(key: string, fallback: T): T {
  const raw = readStorageString(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
