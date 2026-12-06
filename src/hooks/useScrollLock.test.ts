import { renderHook } from '@testing-library/react';

import { useScrollLock } from './useScrollLock';

describe('useScrollLock', () => {
  beforeEach(() => {
    document.body.style.overflow = 'auto';
    document.documentElement.style.overflow = 'scroll';
  });

  it('ref-counts nested locks and restores original overflow only after the last lock releases', () => {
    const first = renderHook(({ locked }) => useScrollLock(locked), {
      initialProps: { locked: true },
    });
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overflow).toBe('hidden');

    const second = renderHook(({ locked }) => useScrollLock(locked), {
      initialProps: { locked: true },
    });
    expect(document.body.style.overflow).toBe('hidden');

    // 关闭第一个弹窗时，第二个弹窗仍打开，滚动锁不能提前解除
    first.rerender({ locked: false });
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overflow).toBe('hidden');

    // 关闭最后一个弹窗后精准还原初始 overflow
    second.unmount();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.documentElement.style.overflow).toBe('scroll');
  });
});
