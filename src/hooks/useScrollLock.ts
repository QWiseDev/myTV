'use client';

import { useEffect } from 'react';

let activeScrollLockCount = 0;
let savedBodyOverflow = '';
let savedHtmlOverflow = '';

/**
 * 全局引用计数式滚动锁：
 * 多个弹窗/抽屉叠加打开时，仅首次锁定并记录原始 overflow，
 * 最后一个解锁时再精准还原，避免先关的弹窗把后开弹窗的滚动锁冲掉。
 */
export function useScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked || typeof document === 'undefined') {
      return undefined;
    }

    const body = document.body;
    const html = document.documentElement;

    if (activeScrollLockCount === 0) {
      savedBodyOverflow = body.style.overflow;
      savedHtmlOverflow = html.style.overflow;
      body.style.overflow = 'hidden';
      html.style.overflow = 'hidden';
    }
    activeScrollLockCount += 1;

    return () => {
      activeScrollLockCount = Math.max(0, activeScrollLockCount - 1);
      if (activeScrollLockCount === 0) {
        body.style.overflow = savedBodyOverflow;
        html.style.overflow = savedHtmlOverflow;
      }
    };
  }, [locked]);
}
