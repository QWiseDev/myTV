import type Artplayer from 'artplayer';
import type Hls from 'hls.js';

export type HlsConstructor = typeof Hls;

export type ArtplayerCdnConstructor = (new (
  option: ConstructorParameters<typeof Artplayer>[0],
) => Artplayer) & {
  PLAYBACK_RATE: number[];
  FULLSCREEN_WEB_IN_BODY: boolean;
  USE_RAF: boolean;
  REMOVE_SRC_WHEN_DESTROY: boolean;
};

export type DanmukuCdnPluginFactory = (
  config: ReturnType<
    typeof import('@/app/play/utils/danmakuConfig').getOptimizedDanmakuConfig
  >,
) => unknown;

export interface CdnLibraryDescriptor<T> {
  id: 'artplayer' | 'artplayer-plugin-danmuku' | 'hls.js';
  /** npm 路径（拼接在 CDN base 之后），如 artplayer@5.4.0/dist/artplayer.js */
  npmPath: string;
  /** 与本地 node_modules 产物逐字节一致的 SHA-384 SRI，防止第三方 CDN 篡改 */
  integrity: string;
  /** 从 window 上读取 UMD 全局导出 */
  readGlobal: () => T | null;
  /** 将本地 fallback 结果写回 window 以便复用 */
  writeGlobal: (value: T) => void;
  /** 所有外部 CDN 失败时的本地动态分包兜底 */
  loadLocal: () => Promise<T>;
}

declare global {
  interface Window {
    Artplayer?: ArtplayerCdnConstructor;
    artplayerPluginDanmuku?: DanmukuCdnPluginFactory;
    Hls?: HlsConstructor;
  }
}

/**
 * 国内线路优化的免费 npm CDN 优先级列表（均支持标准 `<base>/<pkg>@<ver>/<file>` 路径）：
 * 1. cdn.jsdmirror.com：腾讯云 EdgeOne 国内节点 jsDelivr 镜像，国内低延迟；
 * 2. s4.zstatic.net：火山引擎国内节点镜像；
 * 3. fastly.jsdelivr.net：Fastly 全球边缘节点（海外及联通/电信备用）。
 * 所有外链脚本均强制附带 SHA-384 SRI 校验与单源 2.5s 超时，任一异常自动切换下一源并最终回退本地分包。
 * 可通过环境变量 NEXT_PUBLIC_PLAYER_CDN_BASES（逗号分隔，或设为 off/none 禁用外链）自定义。
 */
export const DEFAULT_PLAYER_CDN_BASES = [
  'https://cdn.jsdmirror.com/npm',
  'https://s4.zstatic.net/npm',
  'https://fastly.jsdelivr.net/npm',
] as const;

const CDN_SCRIPT_TIMEOUT_MS = 2_500;

let preferredCdnBase: string | null = null;
const preconnectedOrigins = new Set<string>();
const inflightCdnLoads = new Map<string, Promise<unknown>>();

export function resolvePlayerCdnBases(
  envValue: string | undefined = process.env.NEXT_PUBLIC_PLAYER_CDN_BASES,
): string[] {
  if (typeof envValue === 'string') {
    const trimmed = envValue.trim();
    if (
      trimmed.toLowerCase() === 'off' ||
      trimmed.toLowerCase() === 'none' ||
      trimmed.toLowerCase() === 'false'
    ) {
      return [];
    }
    if (trimmed.length > 0) {
      const custom = trimmed
        .split(',')
        .map((item) => item.trim().replace(/\/+$/, ''))
        .filter((item) => /^https?:\/\//i.test(item));
      if (custom.length > 0) {
        return custom;
      }
    }
  }
  return [...DEFAULT_PLAYER_CDN_BASES];
}

function getOrderedCdnBases(customBases?: string[]): string[] {
  const bases = customBases ?? resolvePlayerCdnBases();
  if (!preferredCdnBase || !bases.includes(preferredCdnBase)) {
    return bases;
  }
  return [
    preferredCdnBase,
    ...bases.filter((base) => base !== preferredCdnBase),
  ];
}

function canUseDomScriptLoader(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  return Boolean(document.head || document.body);
}

/**
 * 提前对首选 CDN 域名建立 TCP/TLS 连接，缩短首次外链脚本 TTFB。
 */
export function preconnectPlayerCdn(customBases?: string[]): void {
  if (!canUseDomScriptLoader()) return;
  if (process.env.NODE_ENV === 'test' && !customBases) return;

  const [primaryBase] = getOrderedCdnBases(customBases);
  if (!primaryBase) return;

  try {
    const origin = new URL(primaryBase).origin;
    if (preconnectedOrigins.has(origin)) return;
    preconnectedOrigins.add(origin);

    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = origin;
    link.crossOrigin = 'anonymous';
    document.head?.appendChild(link);
  } catch {
    // ignore invalid url
  }
}

export function loadScriptWithTimeout(
  src: string,
  integrity: string,
  timeoutMs = CDN_SCRIPT_TIMEOUT_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!canUseDomScriptLoader()) {
      reject(new Error('DOM unavailable'));
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.crossOrigin = 'anonymous';
    if (integrity) {
      script.integrity = integrity;
    }

    let settled = false;
    const cleanup = () => {
      script.onload = null;
      script.onerror = null;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      script.remove();
      reject(new Error(`CDN script timeout: ${src}`));
    }, timeoutMs);

    script.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      script.remove();
      reject(new Error(`CDN script failed: ${src}`));
    };

    (document.head || document.body).appendChild(script);
  });
}

export interface LoadLibraryOptions {
  cdnBases?: string[];
  timeoutMs?: number;
  scriptLoader?: (
    src: string,
    integrity: string,
    timeoutMs: number,
  ) => Promise<void>;
  /** 仅单元测试用：显式开启外链尝试（默认测试环境直走本地 fallback 保持零网络依赖） */
  allowExternalInTest?: boolean;
}

export async function loadCdnLibraryWithFallback<T>(
  descriptor: CdnLibraryDescriptor<T>,
  options: LoadLibraryOptions = {},
): Promise<T> {
  const existing = descriptor.readGlobal();
  if (existing) {
    return existing;
  }

  const cacheKey = descriptor.id;
  if (!options.cdnBases && !options.scriptLoader) {
    const pending = inflightCdnLoads.get(cacheKey);
    if (pending) {
      return pending as Promise<T>;
    }
  }

  const task = (async (): Promise<T> => {
    const shouldTryCdn =
      canUseDomScriptLoader() &&
      (process.env.NODE_ENV !== 'test' ||
        options.allowExternalInTest === true ||
        Boolean(options.scriptLoader));

    if (shouldTryCdn) {
      const bases = getOrderedCdnBases(options.cdnBases);
      const timeoutMs = options.timeoutMs ?? CDN_SCRIPT_TIMEOUT_MS;
      const runScript = options.scriptLoader ?? loadScriptWithTimeout;

      for (const base of bases) {
        const url = `${base}/${descriptor.npmPath}`;
        try {
          await runScript(url, descriptor.integrity, timeoutMs);
          const loaded = descriptor.readGlobal();
          if (loaded) {
            preferredCdnBase = base;
            return loaded;
          }
        } catch {
          // 当前 CDN 节点不可用/超时/SRI 不匹配，自动尝试下一节点
        }
      }
    }

    const localValue = await descriptor.loadLocal();
    if (typeof window !== 'undefined') {
      descriptor.writeGlobal(localValue);
    }
    return localValue;
  })();

  if (!options.cdnBases && !options.scriptLoader) {
    inflightCdnLoads.set(cacheKey, task);
    void task
      .catch(() => undefined)
      .finally(() => {
        if (inflightCdnLoads.get(cacheKey) === task) {
          inflightCdnLoads.delete(cacheKey);
        }
      });
  }

  return task;
}

export const ARTPLAYER_CDN_DESCRIPTOR: CdnLibraryDescriptor<ArtplayerCdnConstructor> =
  {
    id: 'artplayer',
    npmPath: 'artplayer@5.4.0/dist/artplayer.js',
    integrity:
      'sha384-w5IjjTXa5FVlGgCubBLyhTG2jrrNp7ktdnxNNUdVZuYwpQ5OqIab8c1gjKDD3+uO',
    readGlobal: () =>
      typeof window !== 'undefined' && typeof window.Artplayer === 'function'
        ? window.Artplayer
        : null,
    writeGlobal: (value) => {
      window.Artplayer = value;
    },
    loadLocal: () =>
      import('artplayer').then(
        (m) => m.default as unknown as ArtplayerCdnConstructor,
      ),
  };

export const DANMUKU_CDN_DESCRIPTOR: CdnLibraryDescriptor<DanmukuCdnPluginFactory> =
  {
    id: 'artplayer-plugin-danmuku',
    npmPath: 'artplayer-plugin-danmuku@5.3.0/dist/artplayer-plugin-danmuku.js',
    integrity:
      'sha384-4PbC9s6PjmMZQyOIwKCKcMc0bBIZpceOY7dq73SmjVY5VIZJAsG/NNUfkbZF/sjd',
    readGlobal: () =>
      typeof window !== 'undefined' &&
      typeof window.artplayerPluginDanmuku === 'function'
        ? window.artplayerPluginDanmuku
        : null,
    writeGlobal: (value) => {
      window.artplayerPluginDanmuku = value;
    },
    loadLocal: () =>
      import('artplayer-plugin-danmuku').then((m) => {
        if (typeof m.default !== 'function') {
          throw new TypeError('Invalid artplayer-plugin-danmuku module');
        }
        return m.default as DanmukuCdnPluginFactory;
      }),
  };

export const HLS_CDN_DESCRIPTOR: CdnLibraryDescriptor<HlsConstructor> = {
  id: 'hls.js',
  npmPath: 'hls.js@1.7.4/dist/hls.min.js',
  integrity:
    'sha384-p9vgU/7IYJWd3I4STrtqxqR/2cAQlhIX7D/HrTnIMEjjcUox165b7se7sxmm3zDg',
  readGlobal: () =>
    typeof window !== 'undefined' && typeof window.Hls === 'function'
      ? window.Hls
      : null,
  writeGlobal: (value) => {
    window.Hls = value;
  },
  loadLocal: () => import('hls.js').then((m) => m.default),
};

export function loadArtplayerModule(
  options?: LoadLibraryOptions,
): Promise<ArtplayerCdnConstructor> {
  return loadCdnLibraryWithFallback(ARTPLAYER_CDN_DESCRIPTOR, options);
}

export function loadDanmukuPluginModule(
  options?: LoadLibraryOptions,
): Promise<DanmukuCdnPluginFactory> {
  return loadCdnLibraryWithFallback(DANMUKU_CDN_DESCRIPTOR, options);
}

export function loadHlsModule(
  options?: LoadLibraryOptions,
): Promise<HlsConstructor> {
  return loadCdnLibraryWithFallback(HLS_CDN_DESCRIPTOR, options);
}

export function resetPlayerCdnLoaderForTests(): void {
  preferredCdnBase = null;
  preconnectedOrigins.clear();
  inflightCdnLoads.clear();
}
