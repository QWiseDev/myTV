jest.mock('hls.js', () => ({
  __esModule: true,
  default: {
    DefaultConfig: {
      loader: jest.fn(),
    },
    ErrorDetails: {
      BUFFER_APPEND_ERROR: 'bufferAppendError',
      FRAG_LOAD_ERROR: 'fragLoadError',
      FRAG_PARSING_ERROR: 'fragParsingError',
      LEVEL_LOAD_ERROR: 'levelLoadError',
      MANIFEST_LOAD_ERROR: 'manifestLoadError',
      MSE_ERROR: 'mseError',
      MSE_UNSUPPORTED_CODEC: 'mseUnsupportedCodec',
    },
    ErrorTypes: {
      MEDIA_ERROR: 'mediaError',
      NETWORK_ERROR: 'networkError',
    },
  },
}));

import { computeDynamicBufferTarget } from './dynamicBuffer';
import {
  extractHlsHttpStatus,
  getAdaptiveHlsConfig,
  getOptimizedHlsConfig,
  handleHlsError,
  initAdaptiveHls,
  isAuthRejectedManifestError,
  isRecoverableFragmentParsingError,
  isRecoverableTimestampAppendError,
  isServerUnavailableManifestError,
} from './hlsConfig';

type HlsErrorHandlerInstance = Parameters<typeof handleHlsError>[2];

describe('hlsConfig error guards', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('extractHlsHttpStatus reads status from nested HLS response shapes', () => {
    expect(extractHlsHttpStatus({ response: { status: 503 } })).toBe(503);
    expect(extractHlsHttpStatus({ networkDetails: { code: 502 } })).toBe(502);
    expect(extractHlsHttpStatus({ err: { status: 429 } })).toBe(429);
    expect(extractHlsHttpStatus({ code: 404 })).toBe(404);
  });

  test('extractHlsHttpStatus ignores invalid values', () => {
    expect(extractHlsHttpStatus({ response: { status: '503' } })).toBeNull();
    expect(extractHlsHttpStatus({ response: { status: Infinity } })).toBeNull();
    expect(extractHlsHttpStatus(null)).toBeNull();
  });

  test('isServerUnavailableManifestError only matches 5xx manifest-like load errors', () => {
    expect(
      isServerUnavailableManifestError({
        details: 'manifestLoadError',
        response: { status: 503 },
      }),
    ).toBe(true);
    expect(
      isServerUnavailableManifestError({
        details: 'levelLoadError',
        response: { status: 502 },
      }),
    ).toBe(true);
    expect(
      isServerUnavailableManifestError({
        details: 'fragLoadError',
        response: { status: 500 },
      }),
    ).toBe(true);
    expect(
      isServerUnavailableManifestError({
        details: 'manifestLoadError',
        response: { status: 404 },
      }),
    ).toBe(false);
    expect(
      isServerUnavailableManifestError({
        details: 'bufferAppendError',
        response: { status: 503 },
      }),
    ).toBe(false);
  });

  test('recoverable guards match parser and timestamp append errors', () => {
    expect(
      isRecoverableFragmentParsingError({ details: 'fragParsingError' }),
    ).toBe(true);
    expect(
      isRecoverableTimestampAppendError({
        details: 'bufferAppendError',
        err: { message: 'SourceBuffer timestamp offset invalid' },
      }),
    ).toBe(true);
    expect(
      isRecoverableTimestampAppendError({
        details: 'bufferAppendError',
        error: 'timestamp discontinuity',
      }),
    ).toBe(true);
    expect(
      isRecoverableTimestampAppendError({
        details: 'bufferAppendError',
        err: { message: 'quota exceeded' },
      }),
    ).toBe(false);
  });

  test('media fatal errors do not notify fatal handler when recovery starts', () => {
    jest.spyOn(console, 'error').mockImplementation();
    jest.spyOn(console, 'log').mockImplementation();
    const recoverMediaError = jest.fn();
    const hls = {
      recoverMediaError,
      startLoad: jest.fn(),
      destroy: jest.fn(),
      trigger: jest.fn(),
      levels: [],
      currentLevel: -1,
    } as unknown as HlsErrorHandlerInstance;
    const onFatalError = jest.fn();

    handleHlsError(
      'hlsError',
      { fatal: true, type: 'mediaError', details: 'bufferStalledError' },
      hls,
      document.createElement('video'),
      onFatalError,
    );

    expect(recoverMediaError).toHaveBeenCalledTimes(1);
    expect(onFatalError).not.toHaveBeenCalled();
  });

  test('non-fatal HLS errors are not logged as console errors', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation();
    const consoleWarn = jest.spyOn(console, 'warn').mockImplementation();
    const hls = {
      recoverMediaError: jest.fn(),
      startLoad: jest.fn(),
      destroy: jest.fn(),
      trigger: jest.fn(),
      levels: [],
      currentLevel: -1,
    } as unknown as HlsErrorHandlerInstance;

    handleHlsError(
      'hlsError',
      { fatal: false, type: 'mediaError', details: 'bufferSeekOverHole' },
      hls,
      document.createElement('video'),
    );

    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).toHaveBeenCalledWith(
      'HLS Error:',
      'hlsError',
      expect.objectContaining({ fatal: false }),
    );
  });

  test('media fatal errors notify fatal handler when recovery throws', () => {
    jest.spyOn(console, 'error').mockImplementation();
    jest.spyOn(console, 'log').mockImplementation();
    const recoverMediaError = jest.fn(() => {
      throw new Error('recover failed');
    });
    const hls = {
      recoverMediaError,
      startLoad: jest.fn(),
      destroy: jest.fn(),
      trigger: jest.fn(),
      levels: [],
      currentLevel: -1,
    } as unknown as HlsErrorHandlerInstance;
    const onFatalError = jest.fn();

    handleHlsError(
      'hlsError',
      { fatal: true, type: 'mediaError', details: 'bufferStalledError' },
      hls,
      document.createElement('video'),
      onFatalError,
    );

    expect(onFatalError).toHaveBeenCalledWith(
      expect.stringContaining('媒体错误'),
    );
  });

  test('notifies fatal handler after fatal network or media retries are exhausted', () => {
    jest.spyOn(console, 'error').mockImplementation();
    jest.spyOn(console, 'warn').mockImplementation();
    const hls = {
      recoverMediaError: jest.fn(),
      startLoad: jest.fn(),
      destroy: jest.fn(),
      trigger: jest.fn(),
      levels: [],
      currentLevel: -1,
    } as unknown as HlsErrorHandlerInstance;
    const video = document.createElement('video');
    const onFatalError = jest.fn();

    // 前两次致命分片网络错误重试 startLoad，第三次销毁并上报触发换源
    for (let i = 0; i < 3; i += 1) {
      handleHlsError(
        'hlsError',
        { fatal: true, type: 'networkError', details: 'fragLoadError' },
        hls,
        video,
        onFatalError,
      );
    }

    expect(hls.startLoad).toHaveBeenCalledTimes(2);
    expect(hls.destroy).toHaveBeenCalledTimes(1);
    expect(onFatalError).toHaveBeenCalledTimes(1);

    // 前两次致命媒体错误调用 recoverMediaError，第三次销毁并上报
    const mediaHls = {
      recoverMediaError: jest.fn(),
      startLoad: jest.fn(),
      destroy: jest.fn(),
      trigger: jest.fn(),
      levels: [],
      currentLevel: -1,
    } as unknown as HlsErrorHandlerInstance;
    const onMediaFatal = jest.fn();
    for (let i = 0; i < 3; i += 1) {
      handleHlsError(
        'hlsError',
        { fatal: true, type: 'mediaError', details: 'bufferStalledError' },
        mediaHls,
        video,
        onMediaFatal,
      );
    }

    expect(mediaHls.recoverMediaError).toHaveBeenCalledTimes(2);
    expect(mediaHls.destroy).toHaveBeenCalledTimes(1);
    expect(onMediaFatal).toHaveBeenCalledTimes(1);
  });

  test('manifestLoadError uses bounded retries instead of 500ms unconditional failure and guards destroyed MSE timer', () => {
    jest.useFakeTimers();
    jest.spyOn(console, 'error').mockImplementation();
    jest.spyOn(console, 'warn').mockImplementation();

    const hls = {
      recoverMediaError: jest.fn(),
      startLoad: jest.fn(),
      destroy: jest.fn(),
      trigger: jest.fn(),
      levels: [{ height: 1080 }, { height: 720 }],
      currentLevel: -1,
    } as unknown as HlsErrorHandlerInstance;
    const video = document.createElement('video');
    const onFatalError = jest.fn();

    // 第一次 manifestLoadError：仅调用 startLoad 重试，500ms 后不应误触发 onFatalError
    handleHlsError(
      'hlsError',
      { fatal: true, type: 'networkError', details: 'manifestLoadError' },
      hls,
      video,
      onFatalError,
    );
    jest.advanceTimersByTime(600);
    expect(hls.startLoad).toHaveBeenCalledTimes(1);
    expect(onFatalError).not.toHaveBeenCalled();

    // 耗尽重试后销毁实例并上报致命错误
    handleHlsError(
      'hlsError',
      { fatal: true, type: 'networkError', details: 'manifestLoadError' },
      hls,
      video,
      onFatalError,
    );
    handleHlsError(
      'hlsError',
      { fatal: true, type: 'networkError', details: 'manifestLoadError' },
      hls,
      video,
      onFatalError,
    );
    expect(hls.destroy).toHaveBeenCalledTimes(1);
    expect(onFatalError).toHaveBeenCalledTimes(1);

    // MSE_ERROR 启动 1000ms 降级定时器后，若实例在到期前已销毁则不再调用 startLoad
    const mseHls = {
      recoverMediaError: jest.fn(),
      startLoad: jest.fn(),
      destroy: jest.fn(),
      trigger: jest.fn(),
      levels: [{ height: 1080 }, { height: 720 }],
      currentLevel: 0,
    } as unknown as HlsErrorHandlerInstance;

    handleHlsError(
      'hlsError',
      { fatal: true, type: 'mediaError', details: 'mseError' },
      mseHls,
      video,
      jest.fn(),
    );
    // 模拟随后遭遇上游 503 销毁了该实例
    handleHlsError(
      'hlsError',
      {
        fatal: true,
        type: 'networkError',
        details: 'manifestLoadError',
        response: { status: 503 },
      },
      mseHls,
      video,
      jest.fn(),
    );
    jest.advanceTimersByTime(1100);
    expect(mseHls.startLoad).not.toHaveBeenCalled();

    jest.useRealTimers();
  });

  test('ignores re-entrant media errors while recoverMediaError has temporarily reset currentTime to 0', () => {
    jest.useFakeTimers();
    jest.spyOn(console, 'error').mockImplementation();
    const video = document.createElement('video');
    video.currentTime = 420;
    const hls = {
      recoverMediaError: jest.fn(() => {
        // 模拟 hls.js detachMedia() -> video.load() 将 currentTime 暂时清零
        video.currentTime = 0;
      }),
      startLoad: jest.fn(),
      destroy: jest.fn(),
      trigger: jest.fn(),
      levels: [{ height: 1080 }, { height: 720 }],
      currentLevel: 0,
    } as unknown as HlsErrorHandlerInstance;
    const onFatalError = jest.fn();

    handleHlsError(
      'hlsError',
      { fatal: true, type: 'mediaError', details: 'mseError' },
      hls,
      video,
      onFatalError,
    );
    expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
    expect(video.currentTime).toBe(0);

    // 冷却窗口内再次触发致命媒体错误：不应重入 recoverMediaError 把续播点覆盖成 0
    handleHlsError(
      'hlsError',
      { fatal: true, type: 'mediaError', details: 'bufferAppendError' },
      hls,
      video,
      onFatalError,
    );
    expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
    expect(hls.destroy).not.toHaveBeenCalled();

    // MSE 降级定时器到期时即使 video.currentTime 仍为 0，也应使用恢复前记录的 420s
    jest.advanceTimersByTime(1000);
    expect(hls.startLoad).toHaveBeenCalledWith(420);

    jest.useRealTimers();
  });

  test('clears remote playback fallback source on MEDIA_DETACHING before detachMedia', () => {
    const video = document.createElement('video');
    const primary = document.createElement('source');
    primary.src = 'blob:https://example.com/primary';
    const fallback = document.createElement('source');
    fallback.dataset.remotePlayback = '';
    fallback.src = 'https://example.com/ep1.m3u8';
    video.appendChild(primary);
    video.appendChild(fallback);

    const listeners = new Map<string, () => void>();
    const MockHls = jest.fn(() => ({
      on: jest.fn((event: string, cb: () => void) => {
        listeners.set(event, cb);
      }),
      loadSource: jest.fn(),
      attachMedia: jest.fn(),
      destroy: jest.fn(),
    })) as unknown as typeof import('hls.js').default;
    (MockHls as unknown as { Events: Record<string, string> }).Events = {
      MEDIA_DETACHING: 'hlsMediaDetaching',
      DESTROYING: 'hlsDestroying',
      ERROR: 'hlsError',
    };

    initAdaptiveHls(video, 'https://example.com/ep2.m3u8', {
      deviceInfo: { isMobile: false, isIOS: false, isIOS13: false },
      blockAdEnabled: true,
      HlsCtor: MockHls,
    });

    // 初始化完成后再挂回投屏备用 source，模拟 ManagedMediaSource 播放期间触发 recoverMediaError -> detachMedia
    const runtimeFallback = document.createElement('source');
    runtimeFallback.dataset.remotePlayback = '';
    runtimeFallback.src = 'https://example.com/ep2.m3u8';
    video.appendChild(runtimeFallback);
    expect(video.querySelector('source[data-remote-playback]')).not.toBeNull();

    listeners.get('hlsMediaDetaching')?.();
    expect(video.querySelector('source[data-remote-playback]')).toBeNull();
  });

  test('fast-fails on fatal 403 fragment errors and reports frag.url instead of 未知地址', () => {
    jest.spyOn(console, 'error').mockImplementation();
    jest.spyOn(console, 'warn').mockImplementation();
    const hls = {
      recoverMediaError: jest.fn(),
      startLoad: jest.fn(),
      destroy: jest.fn(),
      trigger: jest.fn(),
      levels: [],
      currentLevel: -1,
    } as unknown as HlsErrorHandlerInstance;
    const onFatalError = jest.fn();

    expect(
      isAuthRejectedManifestError({
        details: 'fragLoadError',
        response: { code: 403 },
      }),
    ).toBe(true);

    handleHlsError(
      'hlsError',
      {
        fatal: true,
        type: 'networkError',
        details: 'fragLoadError',
        response: { code: 403 },
        frag: { url: 'https://proxy.example/seg/segment?url=ep1.ts' },
      } as Parameters<typeof handleHlsError>[1],
      hls,
      document.createElement('video'),
      onFatalError,
    );

    expect(hls.startLoad).not.toHaveBeenCalled();
    expect(hls.destroy).toHaveBeenCalledTimes(1);
    expect(onFatalError).toHaveBeenCalledWith(
      expect.stringContaining('https://proxy.example/seg/segment?url=ep1.ts'),
    );
  });
});

describe('hlsConfig performance defaults', () => {
  test.each([
    ['medium', 5, 60, 2, 20],
    ['high', 3, 30, 1, 12],
    ['critical', 2, 10, 0.5, 8],
  ] as const)(
    'applies the same %s memory limits at startup and during playback',
    (memoryPressure, target, ceiling, back, megabytes) => {
      const deviceInfo = { isMobile: false, isIOS: false, isIOS13: false };
      const expectedLimits = {
        maxBufferLength: target,
        maxMaxBufferLength: ceiling,
        backBufferLength: back,
        maxBufferSize: megabytes * 1_000_000,
      };
      expect(
        getAdaptiveHlsConfig(
          { deviceInfo, blockAdEnabled: true },
          memoryPressure,
        ),
      ).toMatchObject(expectedLimits);
      expect(
        computeDynamicBufferTarget({
          strategy: 'aggressive',
          deviceInfo,
          speedTier: 'very_slow',
          playbackRate: 2,
          isPaused: true,
          isLive: false,
          stallBoostSeconds: 30,
          estimatedBitrateBps: 4_000_000,
          memoryPressure,
        }),
      ).toMatchObject(expectedLimits);
    },
  );

  test.each([
    ['Android', false, false, 60],
    ['iOS', true, false, 45],
    ['older iOS', true, true, 30],
  ] as const)(
    'sets the initial forward buffer on %s',
    (_, isIOS, isIOS13, seconds) => {
      const config = getOptimizedHlsConfig({
        deviceInfo: { isMobile: true, isIOS, isIOS13 },
        blockAdEnabled: true,
      });
      expect(config.maxBufferLength).toBe(seconds);
    },
  );

  test('keeps desktop playback smooth while capping sustained buffering work', () => {
    const config = getOptimizedHlsConfig({
      deviceInfo: {
        isMobile: false,
        isIOS: false,
        isIOS13: false,
      },
      blockAdEnabled: true,
    });

    expect(config.enableWorker).toBe(true);
    expect(config.testBandwidth).toBe(true);
    expect(config.maxBufferLength).toBe(90);
    expect(config.backBufferLength).toBe(30);
    expect(config.maxMaxBufferLength).toBe(180);
    expect(config.startFragPrefetch).toBe(true);
    expect(config.fragLoadPolicy?.default.timeoutRetry.maxNumRetry).toBe(3);
    expect(config.fragLoadPolicy?.default.errorRetry.maxNumRetry).toBe(4);
  });
});
