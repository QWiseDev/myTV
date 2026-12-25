import {
  type AdFilterWorkerLike,
  DEFAULT_CUSTOM_AD_FILTER_CODE,
  disposeCustomAdFilterWorker,
  filterAdsFromM3U8,
  filterAdsFromM3U8Async,
  removeTypeAnnotations,
  validateCustomAdFilterCode,
} from './ad-filter';

describe('ad-filter', () => {
  test('runs custom ad filter code with TypeScript-style signature', () => {
    const manifest = [
      '#EXTM3U',
      '#EXTINF:10,',
      'main-1.ts',
      '#EXTINF:10,',
      'ad-1.ts',
    ].join('\n');
    const customCode = `
function filterAdsFromM3U8(type: string, m3u8Content: string): string {
  return m3u8Content
    .split('\\n')
    .filter((line) => !line.includes('ad-1.ts'))
    .join('\\n');
}`;

    expect(
      filterAdsFromM3U8(manifest, {
        type: 'source-a',
        customCode,
      }),
    ).toBe(['#EXTM3U', '#EXTINF:10,', 'main-1.ts', '#EXTINF:10,'].join('\n'));
  });

  test('falls back to default filter when custom code throws', () => {
    const manifest = [
      '#EXTM3U',
      '#EXTINF:10,',
      'main-1.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXT-X-CUE-OUT:DURATION=10',
      '#EXTINF:10,',
      'https://cdn.example.com/ads/ad-1.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:10,',
      'main-2.ts',
    ].join('\n');

    expect(
      filterAdsFromM3U8(manifest, {
        customCode:
          'function filterAdsFromM3U8(type, m3u8Content) { throw new Error("bad"); }',
      }),
    ).toBe(
      [
        '#EXTM3U',
        '#EXTINF:10,',
        'main-1.ts',
        '#EXT-X-DISCONTINUITY',
        '#EXTINF:10,',
        'main-2.ts',
      ].join('\n'),
    );
  });

  test('validates custom code and removes supported type annotations', () => {
    expect(
      removeTypeAnnotations(
        'function filterAdsFromM3U8(type: string, m3u8Content: string): string { return m3u8Content; }',
      ),
    ).toBe(
      'function filterAdsFromM3U8(type, m3u8Content) { return m3u8Content; }',
    );

    expect(() =>
      validateCustomAdFilterCode(
        'function filterAdsFromM3U8(type: string, m3u8Content: string): string { return m3u8Content; }',
      ),
    ).not.toThrow();
  });

  test('default custom template drops discontinuity markers', () => {
    const manifest = [
      '#EXTM3U',
      '#EXTINF:10,',
      'main-1.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:10,',
      'main-2.ts',
    ].join('\n');

    expect(
      filterAdsFromM3U8(manifest, {
        customCode: DEFAULT_CUSTOM_AD_FILTER_CODE,
      }),
    ).toBe(
      ['#EXTM3U', '#EXTINF:10,', 'main-1.ts', '#EXTINF:10,', 'main-2.ts'].join(
        '\n',
      ),
    );
  });

  test('sandboxes custom ad filter execution away from host globals and eval', () => {
    const manifest = ['#EXTM3U', '#EXTINF:10,', 'main-1.ts'].join('\n');
    const onCustomError = jest.fn();

    const processAccessResult = filterAdsFromM3U8(manifest, {
      customCode: `
function filterAdsFromM3U8(type, m3u8Content) {
  return String(typeof process) + ':' + JSON.stringify(process.env || {});
}`,
      onCustomError,
    });
    expect(processAccessResult).toBe(manifest);
    expect(onCustomError).toHaveBeenCalled();

    onCustomError.mockClear();
    const fnConstructorEscape = filterAdsFromM3U8(manifest, {
      customCode: `
function filterAdsFromM3U8(type, m3u8Content) {
  return (type.constructor.constructor('return typeof process'))();
}`,
      onCustomError,
    });
    expect(fnConstructorEscape).toBe(manifest);
    expect(onCustomError).toHaveBeenCalled();
  });

  afterEach(() => {
    disposeCustomAdFilterWorker();
  });

  test('filterAdsFromM3U8Async executes custom code inside isolated worker and terminates hung workers on timeout', async () => {
    const manifest = [
      '#EXTM3U',
      '#EXTINF:10,',
      'main-1.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXT-X-CUE-OUT:DURATION=10',
      '#EXTINF:10,',
      'https://cdn.example.com/ads/ad-1.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:10,',
      'main-2.ts',
    ].join('\n');

    // 1. 正常 Worker 执行成功路径
    const okTerminate = jest.fn();
    const okResult = await filterAdsFromM3U8Async(manifest, {
      type: 'iqiyi',
      customCode:
        'function filterAdsFromM3U8(type: string, m3u8Content: string): string { return "#EXTM3U\\ncustom.ts"; }',
      createWorker: () => {
        const worker: AdFilterWorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage(msg) {
            const payload = msg as { id: number; jsCode: string };
            expect(payload.jsCode).not.toContain(': string');
            setTimeout(() => {
              worker.onmessage?.({
                data: {
                  id: payload.id,
                  ok: true,
                  result: '#EXTM3U\ncustom.ts',
                },
              });
            }, 5);
          },
          terminate: okTerminate,
        };
        return worker;
      },
    });
    expect(okResult).toBe('#EXTM3U\ncustom.ts');
    expect(okTerminate).toHaveBeenCalledTimes(1);

    // 2. 死循环脚本超时熔断：立即 terminate Worker 并回退默认安全去广告规则
    const hungTerminate = jest.fn();
    const onCustomError = jest.fn();
    const fallbackResult = await filterAdsFromM3U8Async(manifest, {
      type: 'iqiyi',
      customCode: 'function filterAdsFromM3U8() { while (true) {} }',
      timeoutMs: 25,
      onCustomError,
      createWorker: () => ({
        onmessage: null,
        onerror: null,
        postMessage: () => {
          /* 模拟 Worker 主循环卡死无响应 */
        },
        terminate: hungTerminate,
      }),
    });

    expect(hungTerminate).toHaveBeenCalledTimes(1);
    expect(onCustomError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('超时'),
      }),
    );
    expect(fallbackResult).toBe(
      [
        '#EXTM3U',
        '#EXTINF:10,',
        'main-1.ts',
        '#EXT-X-DISCONTINUITY',
        '#EXTINF:10,',
        'main-2.ts',
      ].join('\n'),
    );
  });

  test('drops disguised mid-roll ads in a foreign directory (ly166 real sample)', () => {
    // 线上真实样本（炼气十万年 EP01，2026-11-29）：正片分片伪装成 index*.jpeg
    // 且广告分片与正片分片均无广告关键词——广告仅凭「DISCONTINUITY 短岛 +
    // 分片目录与主体不一致」识别：正片 /videos/<date>/<hash>/<ep>/、广告 /stream/<date>/<hash>/<id>/
    const manifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:5',
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXTINF:4.800000,',
      '/videos/20250307/67caba7d5905cdf95bee4b84/g5f550/indexA1b2C3d4E5f6.jpeg',
      '#EXTINF:4.800000,',
      '/videos/20250307/67caba7d5905cdf95bee4b84/g5f550/indexB2c3D4e5F6g7.jpeg',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:4.000000,',
      '/stream/20261119/6afe980906206cf1f5be2124/2916b8/indexcaf62037.jpeg',
      '#EXTINF:4.000000,',
      '/stream/20261119/6afe980906206cf1f5be2124/2916b8/indexgfG883Ec.jpeg',
      '#EXTINF:4.000000,',
      '/stream/20261119/6afe980906206cf1f5be2124/2916b8/index83a6fD1D.jpeg',
      '#EXTINF:1.566667,',
      '/stream/20261119/6afe980906206cf1f5be2124/2916b8/indexBD73CEba.jpeg',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:4.800000,',
      '/videos/20250307/67caba7d5905cdf95bee4b84/g5f550/indexC3d4E5f6G7h8.jpeg',
      '#EXTINF:4.800000,',
      '/videos/20250307/67caba7d5905cdf95bee4b84/g5f550/indexD4e5F6g7H8i9.jpeg',
      '#EXT-X-ENDLIST',
    ].join('\n');

    expect(filterAdsFromM3U8(manifest)).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:5',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXTINF:4.800000,',
        '/videos/20250307/67caba7d5905cdf95bee4b84/g5f550/indexA1b2C3d4E5f6.jpeg',
        '#EXTINF:4.800000,',
        '/videos/20250307/67caba7d5905cdf95bee4b84/g5f550/indexB2c3D4e5F6g7.jpeg',
        '#EXT-X-DISCONTINUITY',
        '#EXTINF:4.800000,',
        '/videos/20250307/67caba7d5905cdf95bee4b84/g5f550/indexC3d4E5f6G7h8.jpeg',
        '#EXTINF:4.800000,',
        '/videos/20250307/67caba7d5905cdf95bee4b84/g5f550/indexD4e5F6g7H8i9.jpeg',
        '#EXT-X-ENDLIST',
      ].join('\n'),
    );
  });

  test('keeps long foreign-directory islands (>45s) to avoid false positives', () => {
    // 目录不一致但岛太长（>45s）：可能是正片第二部分（如片尾/多段合成），不删
    // 正片分片数需大于异目录长段，确保多数派基线归属正片目录 /videos/main/
    const mainSegments = Array.from({ length: 16 }, (_, i) => [
      '#EXTINF:4.800000,',
      `/videos/main/ep1-${i}.ts`,
    ]).flat();
    const segments = [];
    for (let i = 0; i < 15; i++) {
      segments.push('#EXTINF:4.000000,', `/stream/other-path/part-${i}.ts`);
    }
    const manifest = [
      '#EXTM3U',
      ...mainSegments,
      '#EXT-X-DISCONTINUITY',
      ...segments,
      '#EXT-X-ENDLIST',
    ].join('\n');

    expect(filterAdsFromM3U8(manifest)).toBe(manifest);
  });

  test('keeps mixed directories when there is no discontinuity boundary', () => {
    // 正片本身就分多目录（无 DISCONTINUITY 边界）：路径指纹差异不作为删除证据
    const manifest = [
      '#EXTM3U',
      '#EXTINF:4.800000,',
      '/videos/main/ep1-a.ts',
      '#EXTINF:4.000000,',
      '/stream/main/ep1-b.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');

    expect(filterAdsFromM3U8(manifest)).toBe(manifest);
  });

  test('drops mid-roll ad island when main is relative-path and ad is absolute-path (lz real sample)', () => {
    // 线上真实样本（两京十五日 EP01，cj.lzcaiji.com，2026-11-29，5分06s 中插漏网）：
    // 正片分片是相对路径（c63795276f5000000.ts，无目录指纹不参与多数派投票），
    // 广告岛分片是绝对路径 /20261003/<hash>/2000k/hls/——广告目录反而成为基线，
    // 「与主体一致」导致漏删。修复：调用方传入 manifest URL（baseUrl），
    // 相对分片解析出真实目录后正片 692 票胜出，广告岛 100% 异目录被删。
    const baseUrl =
      'https://v.lzcdn27.com/20261120/22389_d4f5657d/2000k/hls/index.m3u8';
    const mainSegs = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => [
        '#EXTINF:4.000000,',
        `${prefix}${String(i).padStart(7, '0')}.ts`,
      ]).flat();
    const adSegs = (count: number) =>
      Array.from({ length: count }, (_, i) => [
        '#EXTINF:4.000000,',
        `/20261003/84_9109598f/2000k/hls/751808405d7${String(i).padStart(5, '0')}.ts`,
      ]).flat();
    const manifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:8',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      ...mainSegs('c63795276f5', 20),
      '#EXT-X-DISCONTINUITY',
      ...adSegs(7),
      '#EXT-X-DISCONTINUITY',
      ...mainSegs('c63795276f6', 20),
      '#EXT-X-DISCONTINUITY',
      ...adSegs(7),
      '#EXT-X-DISCONTINUITY',
      ...mainSegs('c63795276f7', 20),
      '#EXT-X-ENDLIST',
    ].join('\n');

    const filtered = filterAdsFromM3U8(manifest, { baseUrl });
    expect(filtered).not.toContain('/20261003/84_9109598f/');
    expect(filtered).toContain('c63795276f50000000.ts');
    expect(filtered).toContain('c63795276f70000019.ts');
    expect(filtered.match(/#EXT-X-DISCONTINUITY/g)).toHaveLength(2);

    // 不传 baseUrl 时保持旧行为（相对分片无法解析目录，不误删任何分片）
    expect(filterAdsFromM3U8(manifest)).toBe(manifest);

    // 异步入口（换源检测/预热链路使用）同样按 baseUrl 生效
    return expect(
      filterAdsFromM3U8Async(manifest, { baseUrl }),
    ).resolves.not.toContain('/20261003/84_9109598f/');
  });

  test('drops 9-segment 3s-sliced adjump mid-roll ad island (bfzy.tv real sample)', () => {
    // 线上真实样本（火旺 EP01，bfzy.tv / v.fengbao14.com，2026-12-05，5分02s 中插漏网）：
    // 正片为 3s 左右相对路径分片 0000000.ts..0000558.ts，中插广告为 9 分片（8×3s + 1.76s = 25.76s）
    // 的 /video/adjump/time/*.ts；旧规则 segmentCount <= 8 放过 9 分片短岛，且 AD_URI_PATTERN 未含 adjump。
    const baseUrl =
      'https://v.fengbao14.com/video/huowang/b2817f7c098f/index.m3u8';
    const makeMain = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => [
        '#EXTINF:3,',
        `${String(start + i).padStart(7, '0')}.ts`,
      ]).flat();
    const adSegs = [
      ...Array.from({ length: 8 }, (_, i) => [
        '#EXTINF:3,',
        `/video/adjump/time/1793281984887000000${i}.ts`,
      ]).flat(),
      '#EXTINF:1.76,',
      '/video/adjump/time/17932819848870000008.ts',
    ];
    const manifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:6',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-MEDIA-SEQUENCE:0',
      ...makeMain(0, 12),
      '#EXT-X-DISCONTINUITY',
      ...adSegs,
      '#EXT-X-DISCONTINUITY',
      ...makeMain(100, 12),
      '#EXT-X-ENDLIST',
    ].join('\n');

    const filteredWithBase = filterAdsFromM3U8(manifest, { baseUrl });
    expect(filteredWithBase).not.toContain('/video/adjump/time/');
    expect(filteredWithBase).toContain('0000000.ts');
    expect(filteredWithBase).toContain('0000111.ts');
    expect(filteredWithBase.match(/#EXT-X-DISCONTINUITY/g)).toHaveLength(1);

    // 即使未传 baseUrl，adjump 显式广告路径词也能命中清除
    const filteredWithoutBase = filterAdsFromM3U8(manifest);
    expect(filteredWithoutBase).not.toContain('/video/adjump/time/');
    expect(filteredWithoutBase.match(/#EXT-X-DISCONTINUITY/g)).toHaveLength(1);
  });

  test('drops post-roll ad island at the end of the manifest (360zy real sample)', () => {
    // 线上真实样本（360zy 源剧集片尾广告，2026-11-29）：中插两段广告岛本可删除，
    // 但片尾广告岛因「最后一节永不删」旧守卫被豁免——正片结束后整段 17.6s
    // 广告（异域 vod.360zyx.vip）一直播到视频结束。
    // 结构：正片头 + 广告岛(4×5s 异域) + 正片主体 + 广告岛 + 正片主体 + 片尾广告岛
    // 注意：正片分片数必须多于广告分片总数，与真实 manifest 比例一致
    // （广告域名刻意不含 ad 等关键词，走纯目录指纹证据，与线上样本相同）
    const mainSegs = (prefix: string) =>
      Array.from({ length: 8 }, (_, i) => [
        '#EXTINF:2.000000,',
        `/20261120/ephash/2040kb/hls/${prefix}-${i}.ts`,
      ]).flat();
    const adSegs = (prefix: string) =>
      Array.from({ length: 4 }, (_, i) => [
        '#EXTINF:5.000000,',
        `https://media.xcdn-360.example.com/20261119/ODbur2pn/hls/${prefix}-${i}.ts`,
      ]).flat();
    const manifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:5',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      ...mainSegs('open'),
      '#EXT-X-DISCONTINUITY',
      ...adSegs('mid1'),
      '#EXT-X-DISCONTINUITY',
      ...mainSegs('body1'),
      '#EXT-X-DISCONTINUITY',
      ...adSegs('mid2'),
      '#EXT-X-DISCONTINUITY',
      ...mainSegs('body2'),
      '#EXT-X-DISCONTINUITY',
      ...adSegs('post'),
      '#EXT-X-ENDLIST',
    ].join('\n');

    const filtered = filterAdsFromM3U8(manifest);
    expect(filtered).not.toContain('media.xcdn-360.example.com');
    expect(filtered).toContain('/20261120/ephash/2040kb/hls/open-0.ts');
    expect(filtered).toContain('/20261120/ephash/2040kb/hls/body2-2.ts');
    // 广告岛连同各自的 DISCONTINUITY 标记一并移除；正片段间标记保留（3 段正片 2 个边界）
    expect(filtered.match(/#EXT-X-DISCONTINUITY/g)).toHaveLength(2);
    // 片尾广告岛被删后仍必须保留 #EXT-X-ENDLIST，避免 hls.js 将点播流误判为直播流
    expect(filtered.trimEnd().endsWith('#EXT-X-ENDLIST')).toBe(true);
  });

  test('drops same-directory disguised mid-roll ads by duration fingerprint and frame-rate cadence (dytt-kan real sample)', () => {
    // 线上真实样本（后会友期 20261203上，dyttzyapi.com / vip.dytt-kan.com，2026-12-03）：
    // 正片与广告全部是同目录 32 位十六进制相对路径 .ts，无广告关键词且目录一致；
    // 正片全量严格 25fps（0.04s 整数倍），4 处中插广告岛（04:56 / 25:18 / 01:01:34 / 01:30:52）
    // 均为 30fps（1/30s）且两两共享完全一致的时长指纹。
    const baseUrl =
      'https://vip.dytt-kan.com/20261203/16757_44e8c3e9/3000k/hls/mixed.m3u8';
    const mainDurations = [
      '5.160000',
      '4.880000',
      '2.640000',
      '7.200000',
      '1.400000',
      '6.320000',
      '3.120000',
      '4.000000',
      '3.520000',
      '1.720000',
    ];
    const makeMainSection = (tag: string, count: number) =>
      Array.from({ length: count }, (_, i) => [
        `#EXTINF:${mainDurations[i % mainDurations.length]},`,
        `${tag}${String(i).padStart(28, '0')}.ts`,
      ]).flat();
    const adA = (tag: string) => [
      '#EXTINF:5.566667,',
      `${tag}0000000000000000000000000001.ts`,
      '#EXTINF:2.933333,',
      `${tag}0000000000000000000000000002.ts`,
      '#EXTINF:5.700000,',
      `${tag}0000000000000000000000000003.ts`,
      '#EXTINF:3.333333,',
      `${tag}0000000000000000000000000004.ts`,
      '#EXTINF:1.533333,',
      `${tag}0000000000000000000000000005.ts`,
    ];
    const adB = (tag: string) => [
      '#EXTINF:6.666667,',
      `${tag}0000000000000000000000000001.ts`,
      '#EXTINF:2.133333,',
      `${tag}0000000000000000000000000002.ts`,
      '#EXTINF:3.233333,',
      `${tag}0000000000000000000000000003.ts`,
      '#EXTINF:5.433333,',
      `${tag}0000000000000000000000000004.ts`,
    ];

    const manifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-TARGETDURATION:8',
      '#EXT-X-DISCONTINUITY',
      ...makeMainSection('aaa1', 10),
      '#EXT-X-DISCONTINUITY',
      ...adA('bbb1'),
      '#EXT-X-DISCONTINUITY',
      ...makeMainSection('aaa2', 10),
      '#EXT-X-DISCONTINUITY',
      ...adB('ccc1'),
      '#EXT-X-DISCONTINUITY',
      ...makeMainSection('aaa3', 10),
      '#EXT-X-DISCONTINUITY',
      ...adA('bbb2'),
      '#EXT-X-DISCONTINUITY',
      ...makeMainSection('aaa4', 10),
      '#EXT-X-DISCONTINUITY',
      ...adB('ccc2'),
      '#EXT-X-DISCONTINUITY',
      ...makeMainSection('aaa5', 10),
      '#EXT-X-ENDLIST',
    ].join('\n');

    const filtered = filterAdsFromM3U8(manifest, { baseUrl });
    expect(filtered).not.toContain('bbb1');
    expect(filtered).not.toContain('bbb2');
    expect(filtered).not.toContain('ccc1');
    expect(filtered).not.toContain('ccc2');
    expect(filtered).toContain('aaa10000000000000000000000000000.ts');
    expect(filtered).toContain('aaa50000000000000000000000000009.ts');
    // 4 处广告岛与各自前导 DISCONTINUITY 均被移除，9 -> 5
    expect(filtered.match(/#EXT-X-DISCONTINUITY/g)).toHaveLength(5);
  });

  test('drops single non-repeating foreign frame-rate ad island inside strict 25fps main video', () => {
    const mainDurations = [
      '5.160000',
      '4.880000',
      '2.640000',
      '3.520000',
      '1.720000',
      '4.000000',
    ];
    const makeMain = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => [
        `#EXTINF:${mainDurations[i % mainDurations.length]},`,
        `${prefix}-${i}.ts`,
      ]).flat();

    const manifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      ...makeMain('main-a', 12),
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:5.566667,',
      'single-ad-1.ts',
      '#EXTINF:2.933333,',
      'single-ad-2.ts',
      '#EXTINF:5.700000,',
      'single-ad-3.ts',
      '#EXTINF:3.333333,',
      'single-ad-4.ts',
      '#EXT-X-DISCONTINUITY',
      ...makeMain('main-b', 12),
      '#EXT-X-ENDLIST',
    ].join('\n');

    const filtered = filterAdsFromM3U8(manifest);
    expect(filtered).not.toContain('single-ad-');
    expect(filtered).toContain('main-a-0.ts');
    expect(filtered).toContain('main-b-11.ts');
  });

  test('drops same-frame-rate repeated mid-roll ad islands by duration fingerprint', () => {
    const mainDurations = ['4.000000', '5.160000', '3.520000', '2.640000'];
    const makeMain = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => [
        `#EXTINF:${mainDurations[i % mainDurations.length]},`,
        `${prefix}-${i}.ts`,
      ]).flat();
    // 同样是 25fps，但同一组非均匀小数时长序列在片中重复出现两次
    const sameFpsAd = (prefix: string) => [
      '#EXTINF:5.120000,',
      `${prefix}-1.ts`,
      '#EXTINF:2.840000,',
      `${prefix}-2.ts`,
      '#EXTINF:6.160000,',
      `${prefix}-3.ts`,
      '#EXTINF:3.240000,',
      `${prefix}-4.ts`,
    ];

    const manifest = [
      '#EXTM3U',
      ...makeMain('main-a', 12),
      '#EXT-X-DISCONTINUITY',
      ...sameFpsAd('repeat-ad-1'),
      '#EXT-X-DISCONTINUITY',
      ...makeMain('main-b', 12),
      '#EXT-X-DISCONTINUITY',
      ...sameFpsAd('repeat-ad-2'),
      '#EXT-X-DISCONTINUITY',
      ...makeMain('main-c', 12),
      '#EXT-X-ENDLIST',
    ].join('\n');

    const filtered = filterAdsFromM3U8(manifest);
    expect(filtered).not.toContain('repeat-ad-1');
    expect(filtered).not.toContain('repeat-ad-2');
    expect(filtered).toContain('main-a-0.ts');
    expect(filtered).toContain('main-c-11.ts');
  });

  test('keeps non-repeating same-cadence short island, repeated uniform integer islands, and long foreign-cadence sections', () => {
    const mainDurations = [
      '5.160000',
      '4.880000',
      '2.640000',
      '3.520000',
      '1.720000',
      '4.000000',
    ];
    const makeMain = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => [
        `#EXTINF:${mainDurations[i % mainDurations.length]},`,
        `${prefix}-${i}.ts`,
      ]).flat();

    // 1. 同帧率且不重复的合法短章节（25fps）保留
    const sameCadenceChapter = [
      '#EXTM3U',
      ...makeMain('main-a', 12),
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:4.480000,',
      'chapter-1.ts',
      '#EXTINF:3.760000,',
      'chapter-2.ts',
      '#EXTINF:5.040000,',
      'chapter-3.ts',
      '#EXT-X-DISCONTINUITY',
      ...makeMain('main-b', 12),
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(sameCadenceChapter)).toBe(sameCadenceChapter);

    // 2. 重复出现的等长整数短章节（[4, 4, 4]）不触发时长指纹，保留
    const uniformIntegerIslands = [
      '#EXTM3U',
      ...makeMain('main-a', 12),
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:4.000000,',
      'bumper-a1.ts',
      '#EXTINF:4.000000,',
      'bumper-a2.ts',
      '#EXTINF:4.000000,',
      'bumper-a3.ts',
      '#EXT-X-DISCONTINUITY',
      ...makeMain('main-b', 12),
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:4.000000,',
      'bumper-b1.ts',
      '#EXTINF:4.000000,',
      'bumper-b2.ts',
      '#EXTINF:4.000000,',
      'bumper-b3.ts',
      '#EXT-X-DISCONTINUITY',
      ...makeMain('main-c', 12),
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(uniformIntegerIslands)).toBe(
      uniformIntegerIslands,
    );

    // 3. 异帧率但超过 45s 的长片段（如 30fps 正片花絮）保留
    const longForeignSection = [
      '#EXTM3U',
      ...makeMain('main-a', 12),
      '#EXT-X-DISCONTINUITY',
      ...Array.from({ length: 12 }, (_, i) => [
        '#EXTINF:4.133333,',
        `bonus-30fps-${i}.ts`,
      ]).flat(),
      '#EXT-X-DISCONTINUITY',
      ...makeMain('main-b', 12),
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(longForeignSection)).toBe(longForeignSection);
  });

  test('handles long unclosed #EXT-X-DATERANGE lines in linear time without ReDoS', () => {
    const evilLine = `#EXT-X-DATERANGE:ID="normal-check",CLASS="${'x'.repeat(30_000)}`;
    const manifest = [
      '#EXTM3U',
      evilLine,
      '#EXTINF:4.0,',
      'seg1.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    const start = Date.now();
    const output = filterAdsFromM3U8(manifest);
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(200);
    expect(output).toContain('seg1.ts');
  });

  test('drops pre-roll, mid-roll, and post-roll ads while preserving headers (ikunzy real sample)', () => {
    // 线上真实样本（后会友期 第20261224期上，ikunzy.com / bfikuncdn.com）：
    // 第 0 秒前置贴片无前导 #EXT-X-DISCONTINUITY，仅在贴片后以 #EXT-X-DISCONTINUITY 衔接正片。
    const baseUrl =
      'https://bfikuncdn.com/20261224/dGPYLvbQ/2112kb/hls/index.m3u8';
    const adBlock = [
      '#EXT-X-KEY:METHOD=NONE',
      '#EXTINF:3,',
      '/20261119/VD50zTBF/10069kb/hls/9xUWg2jV.ts',
      '#EXTINF:3,',
      '/20261119/VD50zTBF/10069kb/hls/OUef8xUK.ts',
      '#EXTINF:5,',
      '/20261119/VD50zTBF/10069kb/hls/Qp6kFo8D.ts',
      '#EXTINF:3,',
      '/20261119/VD50zTBF/10069kb/hls/ooXnv0U0.ts',
      '#EXTINF:3,',
      '/20261119/VD50zTBF/10069kb/hls/6ZBEHjNb.ts',
      '#EXTINF:0.64,',
      '/20261119/VD50zTBF/10069kb/hls/hBBHVOQm.ts',
    ];
    const makeMain = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => [
        '#EXTINF:3,',
        `https://kkzycdn.com:65/20261224/dGPYLvbQ/2112kb/hls/${prefix}-${i}.ts`,
      ]).flat();

    const manifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:6',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-MEDIA-SEQUENCE:0',
      ...adBlock,
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:5.16,',
      'https://kkzycdn.com:65/20261224/dGPYLvbQ/2112kb/hls/fFPm2zMO.ts',
      ...makeMain('part1', 10),
      '#EXT-X-DISCONTINUITY',
      ...adBlock,
      '#EXT-X-DISCONTINUITY',
      ...makeMain('part2', 10),
      '#EXT-X-DISCONTINUITY',
      ...adBlock,
      '#EXT-X-ENDLIST',
    ].join('\n');

    const filtered = filterAdsFromM3U8(manifest, { baseUrl });
    expect(filtered).not.toContain('VD50zTBF');
    expect(filtered).not.toContain('#EXT-X-KEY:METHOD=NONE');
    const filteredLines = filtered.split('\n');
    expect(filteredLines.slice(0, 7)).toEqual([
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:6',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXTINF:5.16,',
      'https://kkzycdn.com:65/20261224/dGPYLvbQ/2112kb/hls/fFPm2zMO.ts',
    ]);
    expect(filtered.match(/#EXT-X-DISCONTINUITY/g)).toHaveLength(1);
    expect(filtered.trimEnd().endsWith('#EXT-X-ENDLIST')).toBe(true);
  });

  test('drops pre-roll ads with explicit markers, ad keywords, or repeated pre/post duration fingerprints', () => {
    // 1. 首段含显式 #EXT-X-CUE-OUT 与广告关键词，头部完整保留且无前导 DISCONTINUITY
    const cueOutPreRoll = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:10',
      '#EXT-X-CUE-OUT:DURATION=10',
      '#EXTINF:10,',
      'https://cdn.example.com/preroll/ad-0.ts',
      '#EXT-X-CUE-IN',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:10,',
      'main-0.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(cueOutPreRoll)).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:10',
        '#EXTINF:10,',
        'main-0.ts',
        '#EXT-X-ENDLIST',
      ].join('\n'),
    );

    // 2. 即使首段无 #EXT-X-CUE-OUT 且仅靠广告路径词命中，也不污染目录基线
    const keywordPreRoll = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXTINF:5,',
      'https://cdn.example.com/ads/pre-1.ts',
      '#EXTINF:5,',
      'https://cdn.example.com/ads/pre-2.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:10,',
      'https://cdn.example.com/video/main-1.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(keywordPreRoll)).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXTINF:10,',
        'https://cdn.example.com/video/main-1.ts',
        '#EXT-X-ENDLIST',
      ].join('\n'),
    );

    // 3. 同目录、同帧率下「首段贴片 + 片尾贴片」共享相同非均匀小数时长指纹
    const mainDurations = ['4.000000', '5.160000', '3.520000', '2.640000'];
    const sameFpsAd = (prefix: string) => [
      '#EXTINF:5.120000,',
      `${prefix}-1.ts`,
      '#EXTINF:2.840000,',
      `${prefix}-2.ts`,
      '#EXTINF:6.160000,',
      `${prefix}-3.ts`,
    ];
    const mainSegs = Array.from({ length: 12 }, (_, i) => [
      `#EXTINF:${mainDurations[i % mainDurations.length]},`,
      `main-${i}.ts`,
    ]).flat();
    const prePostRepeat = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      ...sameFpsAd('pre-ad'),
      '#EXT-X-DISCONTINUITY',
      ...mainSegs,
      '#EXT-X-DISCONTINUITY',
      ...sameFpsAd('post-ad'),
      '#EXT-X-ENDLIST',
    ].join('\n');
    const filteredRepeat = filterAdsFromM3U8(prePostRepeat);
    expect(filteredRepeat).not.toContain('pre-ad-');
    expect(filteredRepeat).not.toContain('post-ad-');
    expect(filteredRepeat).not.toContain('#EXT-X-DISCONTINUITY');
    expect(filteredRepeat).toContain('main-0.ts');
    expect(filteredRepeat.trimEnd().endsWith('#EXT-X-ENDLIST')).toBe(true);
  });

  test('carries sticky #EXT-X-KEY and #EXT-X-MAP across dropped pre-roll/mid-roll sections without leaking ad keys', () => {
    // 1. 首段声明的共享 AES-128 密钥与 #EXT-X-MAP 需下沉到正片首段前
    const sharedKeyManifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/shared.key"',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXTINF:5,',
      'https://cdn.example.com/preroll/ad-1.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:10,',
      'https://cdn.example.com/main/seg-1.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(sharedKeyManifest)).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:7',
        '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/shared.key"',
        '#EXT-X-MAP:URI="init.mp4"',
        '#EXTINF:10,',
        'https://cdn.example.com/main/seg-1.ts',
        '#EXT-X-ENDLIST',
      ].join('\n'),
    );

    // 2. 首段贴片使用独立密钥且正片自带 #EXT-X-KEY 时，不泄露已删贴片密钥
    const adKeyManifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://ads.example.com/ad.key"',
      '#EXTINF:5,',
      'https://ads.example.com/preroll/ad-1.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/main.key"',
      '#EXTINF:10,',
      'https://cdn.example.com/main/seg-1.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    const filteredAdKey = filterAdsFromM3U8(adKeyManifest);
    expect(filteredAdKey).not.toContain('ad.key');
    expect(filteredAdKey).toContain('main.key');

    // 3. 中插被删广告将密钥切换为 METHOD=NONE 后，后续未再声明密钥的正片段需保留 METHOD=NONE
    const keyResetManifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/main.key"',
      '#EXTINF:10,',
      'https://cdn.example.com/main/seg-1.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXT-X-KEY:METHOD=NONE',
      '#EXTINF:5,',
      'https://ads.example.com/ads/ad-1.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:10,',
      'https://cdn.example.com/main/seg-2.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(keyResetManifest)).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/main.key"',
        '#EXTINF:10,',
        'https://cdn.example.com/main/seg-1.ts',
        '#EXT-X-DISCONTINUITY',
        '#EXT-X-KEY:METHOD=NONE',
        '#EXTINF:10,',
        'https://cdn.example.com/main/seg-2.ts',
        '#EXT-X-ENDLIST',
      ].join('\n'),
    );
  });

  test('guards against emptying playlists and preserves legitimate short cold-open sections', () => {
    // 1. 单一媒体分段清单即使命中广告特征或带孤立 DISCONTINUITY，也不删空
    const singleSection = [
      '#EXTM3U',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:10,',
      'https://cdn.example.com/ads/only.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(singleSection)).toBe(singleSection);

    // 2. 所有媒体分段均命中显式广告标记时，原样返回避免空播放列表
    const allMarkedAds = [
      '#EXTM3U',
      '#EXT-X-CUE-OUT:DURATION=10',
      '#EXTINF:10,',
      'a.ts',
      '#EXT-X-DISCONTINUITY',
      '#EXT-X-CUE-OUT:DURATION=10',
      '#EXTINF:10,',
      'b.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(allMarkedAds)).toBe(allMarkedAds);

    // 3. 同目录、同帧率且时长指纹不重复的合法短片头保留
    const mainDurations = [
      '5.160000',
      '4.880000',
      '2.640000',
      '3.520000',
      '1.720000',
      '4.000000',
    ];
    const coldOpen = [
      '#EXTM3U',
      '#EXTINF:4.480000,',
      'cold-open-1.ts',
      '#EXTINF:3.760000,',
      'cold-open-2.ts',
      '#EXT-X-DISCONTINUITY',
      ...Array.from({ length: 20 }, (_, i) => [
        `#EXTINF:${mainDurations[i % mainDurations.length]},`,
        `main-${i}.ts`,
      ]).flat(),
      '#EXT-X-ENDLIST',
    ].join('\n');
    expect(filterAdsFromM3U8(coldOpen)).toBe(coldOpen);
  });
});
