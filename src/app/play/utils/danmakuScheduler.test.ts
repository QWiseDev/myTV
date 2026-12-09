import type { ArtPlayerLike } from './danmakuRuntime';
import { scheduleDanmakuLoadTask } from './danmakuScheduler';
import { createRefTimerSlot } from './playSession';

function createMockArt() {
  const plugin = {
    reset: jest.fn(),
    load: jest.fn(),
    config: jest.fn(),
    show: jest.fn(),
    hide: jest.fn(),
    isHide: false,
    option: { danmuku: [] as unknown[] },
  };
  const art: ArtPlayerLike = {
    notice: { show: '' },
    plugins: { artplayerPluginDanmuku: plugin },
  };
  return { art, plugin };
}

describe('danmakuScheduler', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  test('loads and renders danmaku after delay and clears timerRef', async () => {
    const { art, plugin } = createMockArt();
    const timerRef: { current: ReturnType<typeof setTimeout> | null } = {
      current: null,
    };
    const loadDanmaku = jest
      .fn()
      .mockResolvedValue([{ text: 'hello', time: 2 }]);

    scheduleDanmakuLoadTask({
      delayMs: 500,
      timer: createRefTimerSlot(timerRef),
      getArt: () => art,
      isEnabled: () => true,
      isStillValid: () => true,
      loadDanmaku,
      errorLogPrefix: 'test:',
    });

    expect(timerRef.current).not.toBeNull();
    jest.advanceTimersByTime(500);
    await Promise.resolve();
    await Promise.resolve();

    expect(timerRef.current).toBeNull();
    expect(loadDanmaku).toHaveBeenCalledTimes(1);
    expect(plugin.config).toHaveBeenCalled();
    expect(plugin.load).toHaveBeenCalled();
  });

  test('cancel function prevents scheduled load from firing', () => {
    const { art } = createMockArt();
    const timerRef: { current: ReturnType<typeof setTimeout> | null } = {
      current: null,
    };
    const loadDanmaku = jest.fn().mockResolvedValue([]);

    const cancel = scheduleDanmakuLoadTask({
      delayMs: 500,
      timer: createRefTimerSlot(timerRef),
      getArt: () => art,
      isEnabled: () => true,
      isStillValid: () => true,
      loadDanmaku,
      errorLogPrefix: 'test:',
    });

    cancel();
    jest.advanceTimersByTime(1000);

    expect(timerRef.current).toBeNull();
    expect(loadDanmaku).not.toHaveBeenCalled();
  });

  test('silently ignores AbortError without logging or showing notice', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { art } = createMockArt();
    const loadDanmaku = jest
      .fn()
      .mockRejectedValue(new DOMException('aborted', 'AbortError'));

    scheduleDanmakuLoadTask({
      delayMs: 100,
      getArt: () => art,
      isEnabled: () => true,
      isStillValid: () => true,
      loadDanmaku,
      errorLogPrefix: 'test:',
    });

    jest.advanceTimersByTime(100);
    await Promise.resolve();
    await Promise.resolve();

    expect(errorSpy).not.toHaveBeenCalled();
    expect(art.notice?.show).toBe('');
    errorSpy.mockRestore();
  });
});
