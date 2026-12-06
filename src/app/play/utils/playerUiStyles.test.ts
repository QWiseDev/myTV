import { mountManagedStyle } from './playerUiStyles';

describe('playerUiStyles mountManagedStyle', () => {
  afterEach(() => {
    document.head.querySelectorAll('#test-managed-style').forEach((n) => {
      n.remove();
    });
  });

  test('keeps style tag mounted until the last concurrent holder disposes', () => {
    const releaseA = mountManagedStyle(
      'test-managed-style',
      '.a { color: red; }',
    );
    const releaseB = mountManagedStyle(
      'test-managed-style',
      '.a { color: red; }',
    );

    expect(document.head.querySelectorAll('#test-managed-style')).toHaveLength(
      1,
    );

    releaseA();
    // 第二个持有者仍存活，样式标签不能被提前移除
    expect(document.getElementById('test-managed-style')).not.toBeNull();

    // 重复释放 A 不应重复扣减计数
    releaseA();
    expect(document.getElementById('test-managed-style')).not.toBeNull();

    releaseB();
    expect(document.getElementById('test-managed-style')).toBeNull();
  });
});
