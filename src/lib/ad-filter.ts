type M3u8Section = {
  leadingDiscontinuity: string | null;
  lines: string[];
};

type M3u8SectionStats = {
  totalDuration: number;
  maxSegmentDuration: number;
  segmentCount: number;
  segmentDurations: number[];
  adUriCount: number;
  /** 与全站主体路径指纹不一致的分片数（伪装目录的广告分片） */
  foreignUriCount: number;
  hasExplicitAdMarker: boolean;
};

type ManifestAdContext = {
  baselineDirectoryKey: string | null;
  repeatedDurationFingerprints: Set<string>;
  baselineFrameRateGrids: number[];
};

type AdFilterOptions = {
  type?: string;
  customCode?: string;
  onCustomError?: (error: unknown) => void;
  /**
   * 当前 m3u8 的 URL（重定向后地址优先）。
   * 用于把相对路径分片解析成完整 URL 再提取目录指纹：
   * 部分源（如 lz 类 CDN）正片用相对路径、广告岛用绝对路径，
   * 不解析的话相对分片不参与多数派投票，广告目录反而会成为基线。
   */
  baseUrl?: string;
};

export interface AdFilterWorkerMessageEvent {
  data: unknown;
}

export interface AdFilterWorkerErrorEvent {
  message?: string;
  error?: unknown;
}

export interface AdFilterWorkerLike {
  onmessage: ((event: AdFilterWorkerMessageEvent) => void) | null;
  onerror: ((event: AdFilterWorkerErrorEvent) => void) | null;
  postMessage: (message: unknown) => void;
  terminate: () => void;
}

export type AdFilterAsyncOptions = AdFilterOptions & {
  timeoutMs?: number;
  createWorker?: () => AdFilterWorkerLike;
};

export const DEFAULT_AD_FILTER_WORKER_TIMEOUT_MS = 80;

const AD_URI_PATTERN =
  /(^|[/?&#._=-])(ad|ads|adjump|advert|advertise|advertisement|commercial|preroll|pre-roll|midroll|mid-roll|postroll|post-roll|sponsor|vast|vmap)([/?&#._=-]|$)/i;

const MAX_SHORT_ISLAND_DURATION_SEC = 45;
const MAX_SHORT_ISLAND_SEGMENTS = 24;
const MAX_SHORT_ISLAND_SEGMENT_DURATION_SEC = 15;

const STANDARD_VIDEO_FRAME_RATES = [
  24,
  25,
  30,
  24000 / 1001,
  30000 / 1001,
  50,
  60,
  60000 / 1001,
] as const;

const FRAME_RATE_FIT_TOLERANCE_FRAMES = 0.035;
const MIN_CADENCE_BASELINE_SEGMENTS = 20;
const MIN_CADENCE_BASELINE_FRACTIONAL_SEGMENTS = 10;
const MIN_CADENCE_BASELINE_FIT_RATIO = 0.95;
const MIN_FOREIGN_CADENCE_OFF_GRID_RATIO = 0.5;
const MIN_FOREIGN_CADENCE_ALT_FIT_RATIO = 0.75;

export const DEFAULT_CUSTOM_AD_FILTER_CODE = `function filterAdsFromM3U8(type: string, m3u8Content: string): string {
  if (!m3u8Content) return '';

  const adKeywords = [
    'sponsor',
    '/ad/',
    '/ads/',
    'advert',
    'advertisement',
    '/adjump',
    'redtraffic'
  ];

  const lines = m3u8Content.split('\\n');
  const filteredLines = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (line.includes('#EXT-X-DISCONTINUITY')) {
      i++;
      continue;
    }

    if (line.includes('#EXTINF:') && i + 1 < lines.length) {
      const nextLine = lines[i + 1];
      const containsAdKeyword = adKeywords.some((keyword) =>
        nextLine.toLowerCase().includes(keyword.toLowerCase())
      );

      if (containsAdKeyword) {
        i += 2;
        continue;
      }
    }

    filteredLines.push(line);
    i++;
  }

  return filteredLines.join('\\n');
}`;

export function removeTypeAnnotations(code: string): string {
  return code
    .replace(
      /(\w+)\s*:\s*(string|number|boolean|any|void|never|unknown|object)\s*([,)])/g,
      '$1$3',
    )
    .replace(
      /\)\s*:\s*(string|number|boolean|any|void|never|unknown|object)\s*\{/g,
      ') {',
    )
    .replace(
      /(const|let|var)\s+(\w+)\s*:\s*(string|number|boolean|any|void|never|unknown|object)\s*=/g,
      '$1 $2 =',
    );
}

function isNodeRuntime(): boolean {
  return (
    typeof process !== 'undefined' &&
    Boolean(process.versions?.node) &&
    typeof require === 'function'
  );
}

const AD_FILTER_WORKER_BOOTSTRAP = `
(function () {
  "use strict";
  var safePostMessage = self.postMessage.bind(self);
  var SafeFunction = Function;
  var SafeMap = Map;
  var SafeString = String;
  var blockedGlobals = [
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "EventSource",
    "importScripts",
    "indexedDB",
    "caches",
    "BroadcastChannel",
    "SharedWorker",
    "Worker",
    "navigator"
  ];
  for (var i = 0; i < blockedGlobals.length; i++) {
    try {
      Object.defineProperty(self, blockedGlobals[i], {
        value: undefined,
        writable: false,
        configurable: false
      });
    } catch (_) {}
  }

  var compiledCache = new SafeMap();
  var MAX_COMPILED = 8;

  function getCompiledFilter(jsCode) {
    var cached = compiledCache.get(jsCode);
    if (cached) return cached;
    var fn = new SafeFunction(
      "type",
      "m3u8Content",
      '"use strict";\\n' + jsCode + "\\nreturn filterAdsFromM3U8(type, m3u8Content);"
    );
    if (compiledCache.size >= MAX_COMPILED) {
      var oldest = compiledCache.keys().next().value;
      if (oldest !== undefined) compiledCache.delete(oldest);
    }
    compiledCache.set(jsCode, fn);
    return fn;
  }

  self.onmessage = function (event) {
    var payload = event && event.data;
    if (!payload || typeof payload.id !== "number") return;
    var id = payload.id;
    try {
      var fn = getCompiledFilter(SafeString(payload.jsCode || ""));
      var result = fn.call(
        null,
        SafeString(payload.type || ""),
        SafeString(payload.m3u8Content || "")
      );
      if (typeof result !== "string") {
        throw new Error("自定义去广告函数必须返回字符串");
      }
      safePostMessage({ id: id, ok: true, result: result });
    } catch (err) {
      var message =
        err && typeof err === "object" && "message" in err
          ? SafeString(err.message)
          : SafeString(err);
      safePostMessage({ id: id, ok: false, error: message });
    }
  };
})();
`;

type PendingWorkerTask = {
  resolve: (value: string) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

let sharedWorker: AdFilterWorkerLike | null = null;
let sharedWorkerBlobUrl: string | null = null;
let nextWorkerTaskId = 0;
const pendingWorkerTasks = new Map<number, PendingWorkerTask>();

function createDefaultBrowserWorker(): AdFilterWorkerLike {
  if (
    typeof Worker !== 'function' ||
    typeof Blob !== 'function' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    throw new Error('当前环境不支持 Web Worker 沙箱');
  }

  const blob = new Blob([AD_FILTER_WORKER_BOOTSTRAP], {
    type: 'application/javascript',
  });
  const blobUrl = URL.createObjectURL(blob);
  try {
    const worker = new Worker(blobUrl);
    sharedWorkerBlobUrl = blobUrl;
    return worker as unknown as AdFilterWorkerLike;
  } catch (error) {
    URL.revokeObjectURL(blobUrl);
    throw error;
  }
}

function teardownSharedWorker(reason?: Error): void {
  if (sharedWorker) {
    try {
      sharedWorker.onmessage = null;
      sharedWorker.onerror = null;
      sharedWorker.terminate();
    } catch {
      /* ignore terminate error */
    }
    sharedWorker = null;
  }
  if (sharedWorkerBlobUrl && typeof URL !== 'undefined') {
    try {
      URL.revokeObjectURL(sharedWorkerBlobUrl);
    } catch {
      /* ignore revoke error */
    }
    sharedWorkerBlobUrl = null;
  }
  if (pendingWorkerTasks.size > 0) {
    const fallbackError = reason ?? new Error('自定义去广告 Worker 已终止');
    const tasks = Array.from(pendingWorkerTasks.values());
    pendingWorkerTasks.clear();
    tasks.forEach((task) => {
      clearTimeout(task.timer);
      task.reject(fallbackError);
    });
  }
}

export function disposeCustomAdFilterWorker(): void {
  teardownSharedWorker();
}

function getOrCreateSharedWorker(): AdFilterWorkerLike {
  if (sharedWorker) return sharedWorker;

  const worker = createDefaultBrowserWorker();
  worker.onmessage = (event: AdFilterWorkerMessageEvent) => {
    const data = event?.data as
      | { id?: unknown; ok?: unknown; result?: unknown; error?: unknown }
      | undefined;
    if (!data || typeof data.id !== 'number') return;
    const task = pendingWorkerTasks.get(data.id);
    if (!task) return;
    pendingWorkerTasks.delete(data.id);
    clearTimeout(task.timer);

    if (data.ok === true && typeof data.result === 'string') {
      task.resolve(data.result);
    } else {
      task.reject(
        new Error(
          typeof data.error === 'string' && data.error
            ? data.error
            : '执行自定义去广告代码失败',
        ),
      );
    }
  };
  worker.onerror = (event: AdFilterWorkerErrorEvent) => {
    const msg =
      typeof event?.message === 'string' && event.message
        ? event.message
        : '自定义去广告 Worker 运行异常';
    teardownSharedWorker(new Error(msg));
  };

  sharedWorker = worker;
  return worker;
}

export function runCustomAdFilterCodeInWorker(
  type: string,
  m3u8Content: string,
  customCode: string,
  options: {
    timeoutMs?: number;
    createWorker?: () => AdFilterWorkerLike;
  } = {},
): Promise<string> {
  const jsCode = removeTypeAnnotations(customCode);
  const safeType = String(type);
  const safeContent = String(m3u8Content);
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_AD_FILTER_WORKER_TIMEOUT_MS;

  // 支持注入独立 Worker 工厂（用于测试或一次性隔离校验）
  const customWorkerFactory = options.createWorker;
  if (customWorkerFactory) {
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      let worker: AdFilterWorkerLike;
      try {
        worker = customWorkerFactory();
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      const cleanup = () => {
        try {
          worker.onmessage = null;
          worker.onerror = null;
          worker.terminate();
        } catch {
          /* ignore */
        }
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`自定义去广告代码执行超时 (${timeoutMs}ms)`));
      }, timeoutMs);

      worker.onmessage = (event: AdFilterWorkerMessageEvent) => {
        const data = event?.data as
          | { id?: unknown; ok?: unknown; result?: unknown; error?: unknown }
          | undefined;
        if (!data || settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        if (data.ok === true && typeof data.result === 'string') {
          resolve(data.result);
        } else {
          reject(
            new Error(
              typeof data.error === 'string' && data.error
                ? data.error
                : '自定义去广告函数必须返回字符串',
            ),
          );
        }
      };

      worker.onerror = (event: AdFilterWorkerErrorEvent) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(
          new Error(
            typeof event?.message === 'string' && event.message
              ? event.message
              : '自定义去广告 Worker 执行错误',
          ),
        );
      };

      try {
        worker.postMessage({
          id: 1,
          type: safeType,
          m3u8Content: safeContent,
          jsCode,
        });
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });
  }

  return new Promise<string>((resolve, reject) => {
    let worker: AdFilterWorkerLike;
    try {
      worker = getOrCreateSharedWorker();
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    const id = ++nextWorkerTaskId;
    const timer = setTimeout(() => {
      pendingWorkerTasks.delete(id);
      const timeoutError = new Error(
        `自定义去广告代码执行超时 (${timeoutMs}ms)`,
      );
      // 发生超时说明 Worker 线程可能陷入死循环或灾难性正则回溯，必须立即物理销毁并重建
      teardownSharedWorker(timeoutError);
      reject(timeoutError);
    }, timeoutMs);

    pendingWorkerTasks.set(id, { resolve, reject, timer });

    try {
      worker.postMessage({
        id,
        type: safeType,
        m3u8Content: safeContent,
        jsCode,
      });
    } catch (err) {
      pendingWorkerTasks.delete(id);
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export function runCustomAdFilterCode(
  type: string,
  m3u8Content: string,
  customCode: string,
): string {
  const jsCode = removeTypeAnnotations(customCode);
  const safeType = String(type);
  const safeContent = String(m3u8Content);

  let result: unknown;
  if (isNodeRuntime()) {
    // Node 运行时分支按需加载 vm；浏览器分支不会进入此路径
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const vm = require('vm') as typeof import('vm');
    if (vm && typeof vm.createContext === 'function') {
      const sandbox = Object.create(null) as Record<string, unknown>;
      sandbox.__type = safeType;
      sandbox.__content = safeContent;
      const context = vm.createContext(sandbox, {
        codeGeneration: { strings: false, wasm: false },
      });
      const script = new vm.Script(
        `"use strict";\n${jsCode}\nfilterAdsFromM3U8(__type, __content);`,
      );
      result = script.runInContext(context, { timeout: 50 });
    }
  } else {
    throw new Error(
      '浏览器端禁止在主线程直接同步执行自定义去广告脚本，请使用 filterAdsFromM3U8Async 在 Worker 沙箱中运行',
    );
  }

  if (typeof result !== 'string') {
    throw new Error('自定义去广告函数必须返回字符串');
  }

  return result;
}

export function validateCustomAdFilterCode(code: string): void {
  runCustomAdFilterCode(
    'test',
    ['#EXTM3U', '#EXTINF:10,', 'main.ts'].join('\n'),
    code,
  );
}

export async function validateCustomAdFilterCodeAsync(
  code: string,
  options: {
    timeoutMs?: number;
    createWorker?: () => AdFilterWorkerLike;
  } = {},
): Promise<void> {
  const sampleManifest = ['#EXTM3U', '#EXTINF:10,', 'main.ts'].join('\n');
  if (!options.createWorker && isNodeRuntime()) {
    validateCustomAdFilterCode(code);
    return;
  }
  await runCustomAdFilterCodeInWorker('test', sampleManifest, code, options);
}

function splitM3u8ByDiscontinuity(lines: string[]): M3u8Section[] {
  const sections: M3u8Section[] = [
    {
      leadingDiscontinuity: null,
      lines: [],
    },
  ];

  lines.forEach((line) => {
    if (line.trim().toUpperCase() === '#EXT-X-DISCONTINUITY') {
      sections.push({
        leadingDiscontinuity: line,
        lines: [],
      });
      return;
    }

    sections[sections.length - 1].lines.push(line);
  });

  return sections;
}

function isExplicitAdMarker(line: string): boolean {
  const upper = line.toUpperCase();

  if (
    upper.includes('#EXT-X-CUE-OUT') ||
    upper.includes('#EXT-X-SPLICEPOINT-SCTE35') ||
    upper.includes('#EXT-OATCLS-SCTE35') ||
    upper.includes('SCTE35-OUT') ||
    upper.includes('SCTE35-CMD')
  ) {
    return true;
  }

  if (!upper.startsWith('#EXT-X-DATERANGE')) {
    return false;
  }

  return /(CLASS|ID|X-[A-Z0-9-]+)=["'][^"']*(AD|ADS|ADVERT|COMMERCIAL|SCTE|CUE|VAST|VMAP)[^"']*["']/i.test(
    line,
  );
}

/**
 * 提取分片 URL 的目录指纹（去掉文件名的完整目录前缀）。
 * 苹果 CMS 类源的广告分片常伪装成与正片同名的 index*.jpeg/.ts，
 * 但广告与正片落在不同目录（如正片 /videos/<date>/<hash>/<ep>/、广告 /stream/<date>/<hash>/<id>/），
 * 目录指纹与全站主体不一致即是强广告证据。
 */
function getSegmentDirectoryKey(line: string, baseUrl?: string): string | null {
  const withoutQuery = line.split(/[?#]/)[0];
  let candidate = withoutQuery;
  if (baseUrl) {
    try {
      candidate = new URL(withoutQuery, baseUrl).href;
    } catch {
      // baseUrl 非法时退回原始行提取
    }
  }
  const slashIndex = candidate.lastIndexOf('/');
  if (slashIndex < 0 || slashIndex === 0) return null;
  return candidate.slice(0, slashIndex + 1);
}

/**
 * 统计全 manifest 分片目录指纹的多数派（正片主体路径）。
 * 带显式广告标记（CUE-OUT/SCTE35 等）的节不参与投票：
 * 已知广告岛的目录不能反过来定义「主体基线」，否则正片会被误判为异目录。
 */
function getMajorityDirectoryKey(
  sections: M3u8Section[],
  baseUrl?: string,
): string | null {
  const counts = new Map<string, number>();
  sections.forEach((section) => {
    const isMarkedAdSection = section.lines.some((line) =>
      isExplicitAdMarker(line.trim()),
    );
    if (isMarkedAdSection) return;
    section.lines.forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const key = getSegmentDirectoryKey(trimmed, baseUrl);
      if (!key) return;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
  });

  let majority: string | null = null;
  let majorityCount = 0;
  counts.forEach((count, key) => {
    if (count > majorityCount) {
      majority = key;
      majorityCount = count;
    }
  });
  return majority;
}

function getM3u8SectionStats(
  lines: string[],
  baselineDirectoryKey: string | null,
  baseUrl?: string,
): M3u8SectionStats {
  let pendingDuration: number | null = null;
  let totalDuration = 0;
  let maxSegmentDuration = 0;
  let segmentCount = 0;
  const segmentDurations: number[] = [];
  let adUriCount = 0;
  let foreignUriCount = 0;
  let hasExplicitAdMarker = false;

  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    if (isExplicitAdMarker(trimmed)) {
      hasExplicitAdMarker = true;
    }

    const extInfMatch = trimmed.match(/^#EXTINF:([\d.]+)/i);
    if (extInfMatch) {
      const duration = Number(extInfMatch[1]);
      pendingDuration = Number.isFinite(duration) ? duration : null;
      return;
    }

    if (trimmed.startsWith('#')) return;

    segmentCount += 1;
    if (AD_URI_PATTERN.test(trimmed)) {
      adUriCount += 1;
    }
    if (
      baselineDirectoryKey !== null &&
      (getSegmentDirectoryKey(trimmed, baseUrl) ?? baselineDirectoryKey) !==
        baselineDirectoryKey
    ) {
      foreignUriCount += 1;
    }

    const segmentDuration = pendingDuration ?? 0;
    segmentDurations.push(segmentDuration);
    totalDuration += segmentDuration;
    maxSegmentDuration = Math.max(maxSegmentDuration, segmentDuration);
    pendingDuration = null;
  });

  return {
    totalDuration,
    maxSegmentDuration,
    segmentCount,
    segmentDurations,
    adUriCount,
    foreignUriCount,
    hasExplicitAdMarker,
  };
}

function isShortDiscontinuityIsland(
  section: M3u8Section,
  stats: M3u8SectionStats,
): boolean {
  // 片尾（最后一节）同样适用：部分源的 post-roll 广告岛只在 manifest 末尾出现；
  // 2s~3s 精细切片源（如 bfzy.tv 的 3s×8 + 1.76s = 9 分片 25.76s）在 ≤45s 内可达十余至二十余片
  return (
    section.leadingDiscontinuity !== null &&
    stats.totalDuration > 0 &&
    stats.totalDuration <= MAX_SHORT_ISLAND_DURATION_SEC &&
    stats.segmentCount <= MAX_SHORT_ISLAND_SEGMENTS &&
    stats.maxSegmentDuration <= MAX_SHORT_ISLAND_SEGMENT_DURATION_SEC
  );
}

/**
 * 为短广告岛提取毫秒级分片时长序列指纹。
 * 同目录混淆源（如 dytt-kan 类 32 位十六进制相对路径 .ts）会在片中多次复用同一条广告素材，
 * 其分片时长序列（如 5.566667,2.933333,5.700000,3.333333,1.533333）完全一致。
 * 排除单分片与等长/纯整数序列，避免误伤常规等长分段。
 */
function getDurationFingerprint(durations: number[]): string | null {
  if (durations.length < 2) return null;

  const msValues: number[] = [];
  const distinctMs = new Set<number>();
  let hasFractionalDuration = false;

  for (const duration of durations) {
    if (!Number.isFinite(duration) || duration <= 0) return null;
    const ms = Math.round(duration * 1000);
    msValues.push(ms);
    distinctMs.add(ms);
    if (Math.abs(duration - Math.round(duration)) >= 0.01) {
      hasFractionalDuration = true;
    }
  }

  if (distinctMs.size < 2 || !hasFractionalDuration) {
    return null;
  }

  return msValues.join(',');
}

function getRepeatedShortIslandDurationFingerprints(
  sections: M3u8Section[],
  statsList: M3u8SectionStats[],
): Set<string> {
  const counts = new Map<string, number>();
  const segmentSums = new Map<string, number>();
  let totalNonMarkedSegments = 0;

  sections.forEach((section, index) => {
    const stats = statsList[index];
    if (stats.hasExplicitAdMarker || stats.segmentCount === 0) return;
    totalNonMarkedSegments += stats.segmentCount;

    if (!isShortDiscontinuityIsland(section, stats)) return;
    const fingerprint = getDurationFingerprint(stats.segmentDurations);
    if (!fingerprint) return;
    counts.set(fingerprint, (counts.get(fingerprint) ?? 0) + 1);
    segmentSums.set(
      fingerprint,
      (segmentSums.get(fingerprint) ?? 0) + stats.segmentCount,
    );
  });

  const repeated = new Set<string>();
  counts.forEach((count, fingerprint) => {
    if (count < 2) return;
    const segTotal = segmentSums.get(fingerprint) ?? 0;
    // 防误删：重复短岛必须在清单中占少数，避免纯短片集锦类清单相互误判
    if (segTotal * 2 < totalNonMarkedSegments) {
      repeated.add(fingerprint);
    }
  });
  return repeated;
}

function fitsFrameRateGrid(duration: number, fps: number): boolean {
  if (!Number.isFinite(duration) || duration <= 0) return false;
  const frames = duration * fps;
  return (
    Math.abs(frames - Math.round(frames)) <= FRAME_RATE_FIT_TOLERANCE_FRAMES
  );
}

/**
 * 识别正片主体分片严格遵循的标准视频帧率网格（如国产剧/综艺的 25fps=0.04s 步进）。
 * 同目录混淆广告常由独立 30fps 素材预编码后切片插入，会成片偏离正片帧率网格。
 */
function getBaselineFrameRateGrids(
  sections: M3u8Section[],
  statsList: M3u8SectionStats[],
): number[] {
  const baselineDurations: number[] = [];
  let fractionalCount = 0;

  sections.forEach((section, index) => {
    const stats = statsList[index];
    if (stats.hasExplicitAdMarker || stats.segmentCount === 0) return;
    if (isShortDiscontinuityIsland(section, stats)) return;

    stats.segmentDurations.forEach((duration) => {
      if (!Number.isFinite(duration) || duration <= 0) return;
      baselineDurations.push(duration);
      if (Math.abs(duration - Math.round(duration)) >= 0.01) {
        fractionalCount += 1;
      }
    });
  });

  if (
    baselineDurations.length < MIN_CADENCE_BASELINE_SEGMENTS ||
    fractionalCount < MIN_CADENCE_BASELINE_FRACTIONAL_SEGMENTS
  ) {
    return [];
  }

  const matchingRates = STANDARD_VIDEO_FRAME_RATES.filter((fps) => {
    let fits = 0;
    for (const duration of baselineDurations) {
      if (fitsFrameRateGrid(duration, fps)) {
        fits += 1;
      }
    }
    return fits / baselineDurations.length >= MIN_CADENCE_BASELINE_FIT_RATIO;
  });

  // 全部标准帧率均匹配时（如纯整数时长分片）无区分度，不启用帧率偏离判定
  if (
    matchingRates.length === 0 ||
    matchingRates.length === STANDARD_VIDEO_FRAME_RATES.length
  ) {
    return [];
  }

  return matchingRates;
}

function hasForeignFrameRateCadence(
  durations: number[],
  baselineGrids: number[],
): boolean {
  if (baselineGrids.length === 0 || durations.length < 2) {
    return false;
  }

  for (const baseFps of baselineGrids) {
    let offGridCount = 0;
    for (const duration of durations) {
      if (!fitsFrameRateGrid(duration, baseFps)) {
        offGridCount += 1;
      }
    }
    if (
      offGridCount < 2 ||
      offGridCount / durations.length < MIN_FOREIGN_CADENCE_OFF_GRID_RATIO
    ) {
      return false;
    }
  }

  // 短岛自身需契合另一个标准视频帧率（如 30fps），避免误删非视频帧对齐的异常截断段
  const baselineSet = new Set(baselineGrids);
  return STANDARD_VIDEO_FRAME_RATES.some((candidateFps) => {
    if (baselineSet.has(candidateFps)) return false;
    let fits = 0;
    for (const duration of durations) {
      if (fitsFrameRateGrid(duration, candidateFps)) {
        fits += 1;
      }
    }
    return fits / durations.length >= MIN_FOREIGN_CADENCE_ALT_FIT_RATIO;
  });
}

function shouldDropM3u8Section(
  section: M3u8Section,
  stats: M3u8SectionStats,
  context: ManifestAdContext,
): boolean {
  if (stats.segmentCount === 0) return false;

  if (stats.hasExplicitAdMarker) {
    return true;
  }

  if (!isShortDiscontinuityIsland(section, stats)) {
    return false;
  }

  const hasMostlyAdUris =
    stats.adUriCount > 0 && stats.adUriCount / stats.segmentCount >= 0.5;
  // 伪装目录特征：广告分片无广告关键词但目录指纹与主体不一致（如正片 /videos/、广告 /stream/）
  const hasMostlyForeignUris =
    context.baselineDirectoryKey !== null &&
    stats.foreignUriCount / stats.segmentCount >= 0.5;
  // 重复时长指纹：同一条混淆广告素材在 manifest 中多次中插（同目录/同帧率也能检出）
  const fingerprint = getDurationFingerprint(stats.segmentDurations);
  const hasRepeatedDurationFingerprint =
    fingerprint !== null &&
    context.repeatedDurationFingerprints.has(fingerprint);
  // 帧率时间基准偏离：正片严格遵循固定帧率步进（如 25fps），而短岛按另一标准帧率（如 30fps）切片
  const hasForeignCadence = hasForeignFrameRateCadence(
    stats.segmentDurations,
    context.baselineFrameRateGrids,
  );

  return (
    hasMostlyAdUris ||
    hasMostlyForeignUris ||
    hasRepeatedDurationFingerprint ||
    hasForeignCadence
  );
}

function filterAdsFromM3U8Default(
  m3u8Content: string,
  baseUrl?: string,
): string {
  if (!m3u8Content) return '';

  const hadTrailingNewline = m3u8Content.endsWith('\n');
  const lines = m3u8Content.split('\n');
  const sections = splitM3u8ByDiscontinuity(lines);
  const baselineDirectoryKey = getMajorityDirectoryKey(sections, baseUrl);
  const statsList = sections.map((section) =>
    getM3u8SectionStats(section.lines, baselineDirectoryKey, baseUrl),
  );
  const context: ManifestAdContext = {
    baselineDirectoryKey,
    repeatedDurationFingerprints: getRepeatedShortIslandDurationFingerprints(
      sections,
      statsList,
    ),
    baselineFrameRateGrids: getBaselineFrameRateGrids(sections, statsList),
  };
  let droppedAnySection = false;
  let droppedEndlistLine: string | null = null;

  const filteredLines: string[] = [];
  sections.forEach((section, index) => {
    if (shouldDropM3u8Section(section, statsList[index], context)) {
      droppedAnySection = true;
      const endlistLine = section.lines.find(
        (line) => line.trim().toUpperCase() === '#EXT-X-ENDLIST',
      );
      if (endlistLine) {
        droppedEndlistLine = endlistLine;
      }
      return;
    }

    if (section.leadingDiscontinuity !== null) {
      filteredLines.push(section.leadingDiscontinuity);
    }
    filteredLines.push(...section.lines);
  });

  if (!droppedAnySection) {
    return m3u8Content;
  }

  // 片尾广告岛携带 #EXT-X-ENDLIST 时必须把结束标记补回，
  // 否则 hls.js 会把点播列表误判为直播流（live=true）导致定时重载清单和异常跳点。
  if (
    droppedEndlistLine &&
    !filteredLines.some(
      (line) => line.trim().toUpperCase() === '#EXT-X-ENDLIST',
    )
  ) {
    filteredLines.push(droppedEndlistLine);
  }

  const filteredContent = filteredLines.join('\n');
  return hadTrailingNewline && !filteredContent.endsWith('\n')
    ? `${filteredContent}\n`
    : filteredContent;
}

export function filterAdsFromM3U8(
  m3u8Content: string,
  options: AdFilterOptions = {},
): string {
  const customCode = options.customCode?.trim();
  if (customCode) {
    try {
      return runCustomAdFilterCode(options.type || '', m3u8Content, customCode);
    } catch (error) {
      options.onCustomError?.(error);
    }
  }

  return filterAdsFromM3U8Default(m3u8Content, options.baseUrl);
}

/**
 * 异步去广告入口（浏览器端专用首选）：
 * - 未配置自定义规则时零开销直接运行默认规则；
 * - 配置了自定义 JS 规则时，在隔离 Web Worker 中运行并附带超时熔断（默认 80ms），
 *   超时或抛错时立即终止失控 Worker 并平滑回退至内置安全规则。
 */
export async function filterAdsFromM3U8Async(
  m3u8Content: string,
  options: AdFilterAsyncOptions = {},
): Promise<string> {
  const customCode = options.customCode?.trim();
  if (!customCode) {
    return filterAdsFromM3U8Default(m3u8Content, options.baseUrl);
  }

  try {
    if (!options.createWorker && isNodeRuntime()) {
      return runCustomAdFilterCode(options.type || '', m3u8Content, customCode);
    }
    return await runCustomAdFilterCodeInWorker(
      options.type || '',
      m3u8Content,
      customCode,
      {
        timeoutMs: options.timeoutMs,
        createWorker: options.createWorker,
      },
    );
  } catch (error) {
    options.onCustomError?.(error);
    return filterAdsFromM3U8Default(m3u8Content, options.baseUrl);
  }
}
