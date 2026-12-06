import Hls from 'hls.js';
import type { MutableRefObject } from 'react';

import {
  clearEpisodePrefetchCache,
  prefetchNextEpisodeMedia,
} from './episodePrefetch';
import type { PrefetchClaim } from './fragmentPrefetcher';
import { createAdFilterHlsLoader } from './hlsAdFilterLoader';

class FakeBaseLoader {
  public stats = {
    aborted: false,
    loaded: 0,
    total: 0,
    bwEstimate: 0,
    loading: { start: 0, first: 0, end: 0 },
  };
  public context: unknown = null;
  public config: unknown = null;
  public callbacks: {
    onSuccess?: (...args: unknown[]) => void;
    onAbort?: (...args: unknown[]) => void;
    onTimeout?: (...args: unknown[]) => void;
    onProgress?: (...args: unknown[]) => void;
  } | null = null;
  public nativeLoadCalls: Array<{
    context: { type?: string; url?: string; frag?: { sn?: number } };
    callbacks: {
      onSuccess?: (...args: unknown[]) => void;
      onAbort?: (...args: unknown[]) => void;
      onTimeout?: (...args: unknown[]) => void;
      onProgress?: (...args: unknown[]) => void;
    };
  }> = [];
  public aborted = false;

  load(
    context: { type?: string; url?: string; frag?: { sn?: number } },
    config: unknown,
    callbacks: {
      onSuccess?: (...args: unknown[]) => void;
      onAbort?: (...args: unknown[]) => void;
      onTimeout?: (...args: unknown[]) => void;
      onProgress?: (...args: unknown[]) => void;
    },
  ) {
    this.context = context;
    this.config = config;
    this.callbacks = callbacks;
    this.nativeLoadCalls.push({ context, callbacks });
  }

  abort() {
    this.aborted = true;
    this.callbacks?.onAbort?.(this.stats, this.context, null);
  }

  destroy() {
    this.callbacks = null;
    this.context = null;
  }
}

function createFakeHlsConstructor() {
  return {
    DefaultConfig: {
      loader: FakeBaseLoader,
    },
  } as unknown as typeof import('hls.js').default;
}

describe('createAdFilterHlsLoader prefetch integration', () => {
  const blockAdEnabledRef = { current: false } as MutableRefObject<boolean>;
  const customAdFilterCodeRef = { current: '' } as MutableRefObject<string>;

  it('delivers prefetched fragment directly, strips MPEG-TS prefix, and reports real timing stats', async () => {
    // 4 字节伪装头前缀 + 3 个 188 字节 MPEG-TS 包（每包以 0x47 开头）
    const prefixLen = 4;
    const tsPayloadLen = 188 * 3;
    const rawBytes = new Uint8Array(prefixLen + tsPayloadLen);
    rawBytes.set([0x89, 0x50, 0x4e, 0x47], 0);
    rawBytes[prefixLen] = 0x47;
    rawBytes[prefixLen + 1] = 0x11;
    rawBytes[prefixLen + 188] = 0x47;
    rawBytes[prefixLen + 188 * 2] = 0x47;
    const claim: PrefetchClaim = {
      promise: Promise.resolve({
        url: 'https://cdn.example.com/seg-1.ts',
        data: rawBytes.buffer,
        bytes: rawBytes.byteLength,
        startedAt: 100,
        firstByteAt: 300,
        endAt: 900,
      }),
      cancel: jest.fn(),
    };
    const claimMock = jest.fn(() => claim);

    const LoaderClass = createAdFilterHlsLoader(createFakeHlsConstructor(), {
      blockAdEnabledRef,
      customAdFilterCodeRef,
      source: 'test_source',
      fragmentPrefetcher: { claim: claimMock },
    });

    const loader = new LoaderClass({} as never) as unknown as FakeBaseLoader;
    const onSuccess = jest.fn();

    loader.load(
      { type: 'media-fragment', url: 'https://cdn.example.com/seg-1.ts' },
      { timeout: 10_000 },
      { onSuccess },
    );

    await Promise.resolve();
    await Promise.resolve();

    expect(claimMock).toHaveBeenCalledWith('https://cdn.example.com/seg-1.ts');
    expect(loader.nativeLoadCalls).toHaveLength(0);
    expect(onSuccess).toHaveBeenCalledTimes(1);

    const [response, stats] = onSuccess.mock.calls[0];
    const delivered = new Uint8Array(response.data);
    expect(delivered.byteLength).toBe(tsPayloadLen);
    expect(delivered[0]).toBe(0x47);
    expect(delivered[1]).toBe(0x11);
    expect(stats.loading).toEqual({ start: 100, first: 300, end: 900 });
    expect(stats.loaded).toBe(rawBytes.byteLength);
  });

  it('falls back to native loader when prefetched fragment rejects', async () => {
    const claim: PrefetchClaim = {
      promise: Promise.reject(new Error('network error')),
      cancel: jest.fn(),
    };

    const LoaderClass = createAdFilterHlsLoader(createFakeHlsConstructor(), {
      blockAdEnabledRef,
      customAdFilterCodeRef,
      source: 'test_source',
      fragmentPrefetcher: { claim: () => claim },
    });

    const loader = new LoaderClass({} as never) as unknown as FakeBaseLoader;
    const onSuccess = jest.fn();

    loader.load(
      { type: 'media-fragment', url: 'https://cdn.example.com/seg-2.ts' },
      { timeout: 10_000 },
      { onSuccess },
    );

    await Promise.resolve();
    await Promise.resolve();

    expect(loader.nativeLoadCalls).toHaveLength(1);
    expect(loader.nativeLoadCalls[0].context.url).toBe(
      'https://cdn.example.com/seg-2.ts',
    );
  });

  it('cancels in-flight prefetch claim on abort and does not deliver stale payload', async () => {
    let resolveClaim!: (value: {
      url: string;
      data: ArrayBuffer;
      bytes: number;
      startedAt: number;
      firstByteAt: number;
      endAt: number;
    }) => void;
    const cancel = jest.fn();
    const claim: PrefetchClaim = {
      promise: new Promise((resolve) => {
        resolveClaim = resolve;
      }),
      cancel,
    };

    const LoaderClass = createAdFilterHlsLoader(createFakeHlsConstructor(), {
      blockAdEnabledRef,
      customAdFilterCodeRef,
      source: 'test_source',
      fragmentPrefetcher: { claim: () => claim },
    });

    const loader = new LoaderClass({} as never) as unknown as FakeBaseLoader;
    const onSuccess = jest.fn();
    const onAbort = jest.fn();

    loader.load(
      { type: 'media-fragment', url: 'https://cdn.example.com/seg-3.ts' },
      { timeout: 10_000 },
      { onSuccess, onAbort } as never,
    );

    loader.abort();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onAbort).toHaveBeenCalledTimes(1);

    resolveClaim({
      url: 'https://cdn.example.com/seg-3.ts',
      data: new Uint8Array([0x47]).buffer,
      bytes: 1,
      startedAt: 10,
      firstByteAt: 20,
      endAt: 30,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('races a hedged request when urgent media-fragment stalls, strips prefix, and suppresses native onAbort', async () => {
    jest.useFakeTimers();
    const rawBytes = new Uint8Array(4 + 188 * 3);
    rawBytes.set([0x89, 0x50, 0x4e, 0x47], 0);
    rawBytes[4] = 0x47;
    rawBytes[4 + 188] = 0x47;
    rawBytes[4 + 188 * 2] = 0x47;

    const fetchImpl = jest.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => rawBytes.buffer,
    })) as unknown as typeof fetch;

    const LoaderClass = createAdFilterHlsLoader(createFakeHlsConstructor(), {
      blockAdEnabledRef,
      customAdFilterCodeRef,
      source: 'test_source',
      fetchImpl,
      hedgeDelayMs: 2_000,
      noProgressTimeoutMs: 8_000,
    });

    const loader = new LoaderClass({} as never) as unknown as FakeBaseLoader;
    const onSuccess = jest.fn();
    const onAbort = jest.fn();

    loader.load(
      {
        type: 'media-fragment',
        url: 'https://cdn.example.com/slow-seg.ts',
        frag: { sn: 0 },
      },
      { timeout: 30_000 },
      { onSuccess, onAbort } as never,
    );

    expect(loader.nativeLoadCalls).toHaveLength(1);
    expect(fetchImpl).not.toHaveBeenCalled();

    // 2s 无进展后发起对冲请求并立即胜出
    jest.advanceTimersByTime(2_050);
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(loader.aborted).toBe(true);
    expect(onAbort).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    const [response] = onSuccess.mock.calls[0];
    expect(new Uint8Array(response.data).byteLength).toBe(188 * 3);
    expect(new Uint8Array(response.data)[0]).toBe(0x47);

    loader.destroy();
    jest.useRealTimers();
  });

  it('triggers onTimeout via no-progress watchdog when native fragment hangs', async () => {
    jest.useFakeTimers();
    const LoaderClass = createAdFilterHlsLoader(createFakeHlsConstructor(), {
      blockAdEnabledRef,
      customAdFilterCodeRef,
      source: 'test_source',
      hedgeDelayMs: 0,
      noProgressTimeoutMs: 3_000,
    });

    const loader = new LoaderClass({} as never) as unknown as FakeBaseLoader;
    const onTimeout = jest.fn();
    const onAbort = jest.fn();

    loader.load(
      { type: 'media-fragment', url: 'https://cdn.example.com/hung.ts' },
      { timeout: 60_000 },
      { onTimeout, onAbort } as never,
    );

    jest.advanceTimersByTime(3_050);
    await Promise.resolve();
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(loader.aborted).toBe(true);
    expect(onAbort).not.toHaveBeenCalled();

    loader.destroy();
    jest.useRealTimers();
  });

  it('notifies fragmentPrefetcher on first urgent progress byte once', () => {
    const notifyUrgentProgress = jest.fn();
    const LoaderClass = createAdFilterHlsLoader(createFakeHlsConstructor(), {
      blockAdEnabledRef,
      customAdFilterCodeRef,
      source: 'test_source',
      fragmentPrefetcher: {
        claim: () => null,
        notifyUrgentProgress,
      },
      hedgeDelayMs: 0,
      noProgressTimeoutMs: 0,
    });

    const loader = new LoaderClass({} as never) as unknown as FakeBaseLoader;
    loader.load(
      {
        type: 'media-fragment',
        url: 'https://cdn.example.com/seg-0.ts',
        frag: { sn: 0 },
      },
      { timeout: 30_000 },
      {} as never,
    );

    const wrappedOnProgress = loader.nativeLoadCalls[0].callbacks.onProgress;
    wrappedOnProgress?.({ loaded: 1024 }, loader.context, null, null);
    wrappedOnProgress?.({ loaded: 2048 }, loader.context, null, null);

    expect(notifyUrgentProgress).toHaveBeenCalledTimes(1);
    expect(notifyUrgentProgress).toHaveBeenCalledWith(0);

    loader.destroy();
  });

  describe('hls.js XHR 分片进度', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
      jest.restoreAllMocks();
      jest.useRealTimers();
    });

    async function startDownload(
      fetchImpl: typeof fetch = jest
        .fn()
        .mockRejectedValue(new Error('对冲失败')),
      loadPolicy = { maxLoadTimeMs: 60_000, maxTimeToFirstByteMs: 60_000 },
    ) {
      const request = new Promise<XMLHttpRequest>((resolve) => {
        jest
          .spyOn(XMLHttpRequest.prototype, 'send')
          .mockImplementation(function (this: XMLHttpRequest) {
            resolve(this);
          });
      });
      const notifyUrgentProgress = jest.fn();
      const Loader = createAdFilterHlsLoader(Hls, {
        blockAdEnabledRef,
        customAdFilterCodeRef,
        source: 'test_source',
        fetchImpl,
        fragmentPrefetcher: { claim: () => null, notifyUrgentProgress },
      });
      const loader = new Loader({});
      const onTimeout = jest.fn();
      const onSuccess = jest.fn();
      const onAbort = jest.fn();
      const onError = jest.fn();
      loader.load(
        {
          type: 'media-fragment',
          url: 'https://cdn.example.com/slow.ts',
          responseType: 'arraybuffer',
          frag: { sn: 3 },
        },
        { timeout: loadPolicy.maxLoadTimeMs, loadPolicy },
        { onSuccess, onTimeout, onAbort, onError },
      );
      const xhr = await request;
      const progress = (loaded: number) =>
        xhr.dispatchEvent(new ProgressEvent('progress', { loaded }));
      return {
        loader,
        xhr,
        progress,
        fetchImpl,
        notifyUrgentProgress,
        onSuccess,
        onTimeout,
        onAbort,
        onError,
      };
    }

    function createHedgeStream() {
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          stream = controller;
        },
      });
      const fetchImpl = jest.fn(
        async (_input: RequestInfo | URL, init?: RequestInit) => {
          init?.signal?.addEventListener('abort', () =>
            stream.error(new Error('已取消')),
          );
          return new Response(body);
        },
      );
      return { stream, fetchImpl };
    }

    function finishXhr(xhr: XMLHttpRequest, status: number, bytes = 0) {
      Object.defineProperties(xhr, {
        readyState: { value: XMLHttpRequest.DONE },
        status: { value: status },
        response: { value: new ArrayBuffer(bytes) },
      });
      xhr.dispatchEvent(new Event('readystatechange'));
    }

    function startClaimDownload() {
      const { stream, fetchImpl } = createHedgeStream();
      const send = jest
        .spyOn(XMLHttpRequest.prototype, 'send')
        .mockImplementation(() => undefined);
      let failClaim!: () => void;
      const claim: PrefetchClaim = {
        promise: new Promise((_, reject) => {
          failClaim = () => reject(new Error('预取超时'));
        }),
        cancel: jest.fn(),
      };
      const Loader = createAdFilterHlsLoader(Hls, {
        blockAdEnabledRef,
        customAdFilterCodeRef,
        source: 'test_source',
        fetchImpl,
        fragmentPrefetcher: { claim: () => claim },
      });
      const loader = new Loader({});
      const onSuccess = jest.fn();
      const onTimeout = jest.fn();
      loader.load(
        {
          type: 'media-fragment',
          url: 'https://cdn.example.com/claim.ts',
          responseType: 'arraybuffer',
        },
        { timeout: 10_000, loadPolicy: { maxLoadTimeMs: 10_000 } },
        { onSuccess, onTimeout },
      );
      return { stream, send, failClaim, loader, onSuccess, onTimeout };
    }

    it('领取的在途预取超时后仍可交付正在接收的备用下载', async () => {
      const { stream, send, failClaim, loader, onSuccess, onTimeout } =
        startClaimDownload();
      await jest.advanceTimersByTimeAsync(4_500);
      stream.enqueue(Uint8Array.of(1));
      await jest.advanceTimersByTimeAsync(1_500);
      failClaim();
      await jest.advanceTimersByTimeAsync(3_000);
      expect(send).not.toHaveBeenCalled();
      stream.enqueue(Uint8Array.of(2));
      stream.close();
      await jest.advanceTimersByTimeAsync(1_000);
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(
        Array.from(new Uint8Array(onSuccess.mock.calls[0][0].data)),
      ).toEqual([1, 2]);
      expect(onTimeout).not.toHaveBeenCalled();
      loader.destroy();
    });

    it.each(['先预取失败', '先备用失败'])(
      '%s且两路均失败时，前台回退沿用领取时的总时限',
      async (order) => {
        const { stream, send, failClaim, loader, onTimeout, onSuccess } =
          startClaimDownload();
        const failHedge = () => stream.error(new Error('备用下载失败'));
        const [firstFailure, lastFailure] =
          order === '先预取失败'
            ? [failClaim, failHedge]
            : [failHedge, failClaim];
        await jest.advanceTimersByTimeAsync(4_500);
        stream.enqueue(Uint8Array.of(1));
        await jest.advanceTimersByTimeAsync(1_500);
        firstFailure();
        await jest.advanceTimersByTimeAsync(1_000);
        expect(send).not.toHaveBeenCalled();
        lastFailure();
        await jest.advanceTimersByTimeAsync(2_999);
        expect(send).toHaveBeenCalledTimes(1);
        expect(onTimeout).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(onTimeout).toHaveBeenCalledTimes(1);
        expect(onSuccess).not.toHaveBeenCalled();
        loader.destroy();
      },
    );

    it.each(['停滞', '首字节超时', 'HTTP 错误'])(
      '主请求%s时仍能交付跨过第 8 秒的备用分片',
      async (failure) => {
        const { stream, fetchImpl } = createHedgeStream();
        const {
          loader,
          xhr,
          onSuccess,
          onTimeout,
          onError,
          notifyUrgentProgress,
        } = await startDownload(fetchImpl, {
          maxLoadTimeMs: 60_000,
          maxTimeToFirstByteMs: failure === '首字节超时' ? 6_000 : 60_000,
        });
        await jest.advanceTimersByTimeAsync(4_500);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(notifyUrgentProgress).not.toHaveBeenCalled();
        if (failure === 'HTTP 错误') {
          finishXhr(xhr, 503);
        }
        stream.enqueue(Uint8Array.of(1));
        await jest.advanceTimersByTimeAsync(4_000);
        expect(onTimeout).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
        expect(notifyUrgentProgress.mock.calls).toEqual([[3]]);
        stream.enqueue(Uint8Array.of(2));
        stream.close();
        await jest.advanceTimersByTimeAsync(0);
        expect(onSuccess).toHaveBeenCalledTimes(1);
        expect(
          Array.from(new Uint8Array(onSuccess.mock.calls[0][0].data)),
        ).toEqual([1, 2]);
        loader.destroy();
      },
    );

    it('备用失败后，主请求的字节仍能延长等待并完成分片', async () => {
      const { stream, fetchImpl } = createHedgeStream();
      const { loader, xhr, progress, onSuccess, onTimeout, onError } =
        await startDownload(fetchImpl);
      await jest.advanceTimersByTimeAsync(4_500);
      stream.error(new Error('备用下载失败'));
      progress(3);
      await jest.advanceTimersByTimeAsync(4_000);
      finishXhr(xhr, 200, 4);
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
      expect(onTimeout).not.toHaveBeenCalled();
      loader.destroy();
    });

    it.each([
      ['两路都停滞后', 60_000, 8_000],
      ['达到总时限时', 8_500, 2_500],
    ] as const)(
      '%s只上报一次超时并取消备用下载',
      async (_, maxLoadTimeMs, waitMs) => {
        const { stream, fetchImpl } = createHedgeStream();
        const { loader, onSuccess, onTimeout } = await startDownload(
          fetchImpl,
          {
            maxLoadTimeMs,
            maxTimeToFirstByteMs: 5_000,
          },
        );
        await jest.advanceTimersByTimeAsync(4_500);
        stream.enqueue(Uint8Array.of(1));
        await jest.advanceTimersByTimeAsync(1_500);
        stream.enqueue(Uint8Array.of(2));
        await jest.advanceTimersByTimeAsync(waitMs - 1);
        expect(onTimeout).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(onTimeout).toHaveBeenCalledTimes(1);
        expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
        expect(onSuccess).not.toHaveBeenCalled();
        loader.destroy();
      },
    );

    it('备用请求也失败时交还原请求错误', async () => {
      const { stream, fetchImpl } = createHedgeStream();
      const { loader, xhr, onError, onTimeout } =
        await startDownload(fetchImpl);
      await jest.advanceTimersByTimeAsync(4_500);
      finishXhr(xhr, 503);
      expect(onError).not.toHaveBeenCalled();
      stream.error(new Error('备用下载失败'));
      await jest.advanceTimersByTimeAsync(60_000);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][0].code).toBe(503);
      expect(onTimeout).not.toHaveBeenCalled();
      loader.destroy();
    });

    it.each(['abort', 'destroy'] as const)(
      '%s 时释放备用下载且忽略迟到的进度',
      async (operation) => {
        const { stream, fetchImpl } = createHedgeStream();
        const { loader, progress, onAbort, onSuccess, onTimeout } =
          await startDownload(fetchImpl);
        await jest.advanceTimersByTimeAsync(4_500);
        stream.enqueue(Uint8Array.of(1));
        await jest.advanceTimersByTimeAsync(0);
        loader[operation]();
        expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
        progress(100);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(onAbort).toHaveBeenCalledTimes(operation === 'abort' ? 1 : 0);
        expect(onTimeout).not.toHaveBeenCalled();
        expect(onSuccess).not.toHaveBeenCalled();
      },
    );

    it('持续接收数据超过 8 秒时，使用原请求完成分片', async () => {
      const {
        loader,
        xhr,
        progress,
        fetchImpl,
        notifyUrgentProgress,
        onSuccess,
        onTimeout,
      } = await startDownload();
      for (let loaded = 1; loaded <= 10; loaded += 1) {
        jest.advanceTimersByTime(1_000);
        progress(loaded);
      }
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(onTimeout).not.toHaveBeenCalled();
      expect(notifyUrgentProgress.mock.calls).toEqual([[3]]);
      finishXhr(xhr, 200, 10);
      expect(onSuccess).toHaveBeenCalledTimes(1);
      loader.destroy();
    });

    it('最后一次新增字节后仍会按时对冲和超时', async () => {
      const { loader, progress, fetchImpl, onTimeout } = await startDownload();
      jest.advanceTimersByTime(3_000);
      progress(100);
      jest.advanceTimersByTime(4_499);
      progress(100);
      expect(fetchImpl).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(3_499);
      expect(onTimeout).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(onTimeout).toHaveBeenCalledTimes(1);
      loader.destroy();
    });

    it('中止后忽略旧请求的进度', async () => {
      const {
        loader,
        progress,
        fetchImpl,
        notifyUrgentProgress,
        onTimeout,
        onAbort,
      } = await startDownload();
      loader.abort();
      progress(100);
      jest.advanceTimersByTime(10_000);
      expect(notifyUrgentProgress).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(onTimeout).not.toHaveBeenCalled();
      expect(onAbort).toHaveBeenCalledTimes(1);
      loader.destroy();
    });
  });

  it('serves prefetched next-episode manifest and segment directly from memory cache', async () => {
    const originalFetch = global.fetch;
    clearEpisodePrefetchCache();
    const tsPayload = new Uint8Array(188 * 2);
    tsPayload[0] = 0x47;
    tsPayload[188] = 0x47;

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        url: 'https://cdn.example.com/ep2/index.m3u8',
        text: async () => '#EXTM3U\n#EXTINF:5,\nseg-0.ts\n',
      })
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => tsPayload.buffer,
      }) as unknown as typeof fetch;

    try {
      await expect(
        prefetchNextEpisodeMedia('https://cdn.example.com/ep2/index.m3u8', {
          sourceKey: 'test_source',
        }),
      ).resolves.toBe(true);

      const LoaderClass = createAdFilterHlsLoader(createFakeHlsConstructor(), {
        blockAdEnabledRef,
        customAdFilterCodeRef,
        source: 'test_source',
        hedgeDelayMs: 0,
        noProgressTimeoutMs: 0,
      });

      const manifestLoader = new LoaderClass(
        {} as never,
      ) as unknown as FakeBaseLoader;
      const onManifestSuccess = jest.fn();
      manifestLoader.load(
        { type: 'manifest', url: 'https://cdn.example.com/ep2/index.m3u8' },
        { timeout: 10_000 },
        { onSuccess: onManifestSuccess },
      );
      await Promise.resolve();
      expect(manifestLoader.nativeLoadCalls).toHaveLength(0);
      expect(onManifestSuccess).toHaveBeenCalledTimes(1);
      expect(onManifestSuccess.mock.calls[0][0].data).toContain('seg-0.ts');

      const fragLoader = new LoaderClass(
        {} as never,
      ) as unknown as FakeBaseLoader;
      const onFragSuccess = jest.fn();
      fragLoader.load(
        { type: 'media-fragment', url: 'https://cdn.example.com/ep2/seg-0.ts' },
        { timeout: 10_000 },
        { onSuccess: onFragSuccess },
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(fragLoader.nativeLoadCalls).toHaveLength(0);
      expect(onFragSuccess).toHaveBeenCalledTimes(1);
      expect(
        new Uint8Array(onFragSuccess.mock.calls[0][0].data).byteLength,
      ).toBe(188 * 2);
    } finally {
      clearEpisodePrefetchCache();
      global.fetch = originalFetch;
    }
  });

  it('uses getSource dynamically on media-fragment loads after loader construction', () => {
    let activeSource = 'other_source';
    const LoaderClass = createAdFilterHlsLoader(createFakeHlsConstructor(), {
      blockAdEnabledRef,
      customAdFilterCodeRef,
      source: 'other_source',
      getSource: () => activeSource,
      hedgeDelayMs: 0,
      noProgressTimeoutMs: 0,
    });

    const loader = new LoaderClass({} as never) as unknown as FakeBaseLoader;
    loader.load(
      { type: 'media-fragment', url: 'https://cdn.example.com/a/seg-1.ts' },
      { timeout: 10_000 },
      {},
    );
    expect(loader.nativeLoadCalls[0].context.url).toBe(
      'https://cdn.example.com/a/seg-1.ts',
    );

    activeSource = 'iqiyizyapi.com';
    loader.load(
      { type: 'media-fragment', url: 'https://cdn.example.com/b/seg-1.ts' },
      { timeout: 10_000 },
      {},
    );
    expect(loader.nativeLoadCalls[1].context.url).toBe(
      'https://cdn.example.com/b/seg-1.ts?domianurl=klm-ai.com',
    );
  });
});
