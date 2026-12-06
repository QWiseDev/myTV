/**
 * 外部弹幕开关偏好的统一读写（localStorage）
 */

import {
  PLAY_STORAGE_KEYS,
  readStorageBoolean,
  writeStorageBoolean,
} from '@/lib/media/play-storage';

/**
 * 读取外部弹幕开关偏好。
 * @returns 用户已设置时返回 true/false；从未设置（或读取失败/SSR）时返回 null，由调用方决定默认值。
 */
export function readExternalDanmuPref(): boolean | null {
  return readStorageBoolean(PLAY_STORAGE_KEYS.externalDanmuEnabled, null);
}

/** 持久化外部弹幕开关偏好。 */
export function writeExternalDanmuPref(enabled: boolean): void {
  if (!writeStorageBoolean(PLAY_STORAGE_KEYS.externalDanmuEnabled, enabled)) {
    console.warn('localStorage设置失败');
  }
}
