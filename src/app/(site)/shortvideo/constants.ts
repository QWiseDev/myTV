export interface VideoItem {
  id: string;
  url: string;
  timestamp: number;
}

export interface Category {
  id: string;
  name: string;
  apiUrl: string;
}

export interface VideoProgress {
  time: number;
  duration: number;
  buffered: number;
}

// 栏目配置（api.yujn.cn 随机视频源，由前端直接发 HEAD/GET 请求并追踪重定向获取最终视频直链）
export const CATEGORIES: Category[] = [
  {
    id: 'featured',
    name: '精选',
    apiUrl: 'https://api.yujn.cn/api/zzxjj.php?type=video',
  },
  {
    id: 'selfie',
    name: '自拍',
    apiUrl: 'https://api.yujn.cn/api/duilian.php?type=video',
  },
  {
    id: 'recommend',
    name: '推荐',
    apiUrl: 'https://api.yujn.cn/api/xjj.php?type=video',
  },
  {
    id: 'female',
    name: '女大',
    apiUrl: 'https://api.yujn.cn/api/nvda.php?type=video',
  },
  {
    id: 'suspenders',
    name: '吊带',
    apiUrl: 'https://api.yujn.cn/api/diaodai.php?type=video',
  },
  {
    id: 'pure',
    name: '清纯',
    apiUrl: 'https://api.yujn.cn/api/qingchun.php?type=video',
  },
  {
    id: 'schoolgirl',
    name: '女高',
    apiUrl: 'https://api.yujn.cn/api/nvgao.php?type=video',
  },
  {
    id: 'sweet',
    name: '甜妹',
    apiUrl: 'https://api.yujn.cn/api/tianmei.php?type=video',
  },
  {
    id: 'jade',
    name: '玉足',
    apiUrl: 'https://api.yujn.cn/api/jpmt.php?type=video',
  },
  {
    id: 'black',
    name: '黑丝',
    apiUrl: 'https://api.yujn.cn/api/heisis.php?type=video',
  },
  {
    id: 'white',
    name: '白丝',
    apiUrl: 'https://api.yujn.cn/api/baisis.php?type=video',
  },
  {
    id: 'cosplay',
    name: 'cosplay',
    apiUrl: 'https://api.yujn.cn/api/manzhan.php?type=video',
  },
];

// 当前视频之后至少缓冲的数量，不足时自动预取下一条
export const PRELOAD_AHEAD = 2;
// 切换节流间隔，防止滚轮/滑动连跳
export const NAV_THROTTLE_MS = 400;
// 倍速选项
export const RATE_OPTIONS = [2, 1.5, 1.25, 1, 0.75, 0.5];

const FETCH_TIMEOUT_MS = 10_000;
const MAX_FETCH_ATTEMPTS = 3;
const INVALID_URL_KEYWORDS = [
  '404',
  'error',
  'notfound',
  'not-found',
  'undefined',
];

export const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

function buildRandomizedApiUrl(baseApiUrl: string): string {
  const url = new URL(baseApiUrl);
  url.searchParams.set('t', String(Date.now()));
  url.searchParams.set('r', Math.random().toString(36).slice(2, 10));
  return url.toString();
}

function isLikelyValidVideoUrl(videoUrl: string, requestUrl: string): boolean {
  if (!videoUrl || !videoUrl.startsWith('http') || videoUrl === requestUrl) {
    return false;
  }
  const lower = videoUrl.toLowerCase();
  return !INVALID_URL_KEYWORDS.some((kw) => lower.includes(kw));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveDirectVideoUrl(
  baseApiUrl: string,
): Promise<string> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt < MAX_FETCH_ATTEMPTS; attempt += 1) {
    const requestUrl = buildRandomizedApiUrl(baseApiUrl);
    try {
      let response: Response | null = null;
      try {
        response = await fetchWithTimeout(requestUrl, {
          method: 'HEAD',
          redirect: 'follow',
          cache: 'no-store',
        });
      } catch (headErr) {
        if (headErr instanceof DOMException && headErr.name === 'AbortError') {
          throw headErr;
        }
        // HEAD 失败（如跨域预检或上游不支持 HEAD）时回退到带 Range 的 GET
        response = null;
      }

      if (
        !response ||
        (!response.ok && response.status !== 206) ||
        !isLikelyValidVideoUrl(response.url, requestUrl)
      ) {
        response = await fetchWithTimeout(requestUrl, {
          method: 'GET',
          redirect: 'follow',
          cache: 'no-store',
          headers: { Range: 'bytes=0-1023' },
        });
        await response.body?.cancel().catch(() => undefined);
      }

      if (
        (response.ok || response.status === 206) &&
        isLikelyValidVideoUrl(response.url, requestUrl)
      ) {
        return response.url;
      }

      lastError = new Error(
        response.ok ? '无法解析有效视频直链' : `HTTP ${response.status}`,
      );
    } catch (err) {
      lastError = err;
      // 浏览器因上游未配置 CORS 拦截 fetch（TypeError）时，直接交给 <video> 跟随 302 重定向
      if (err instanceof TypeError) {
        return requestUrl;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('获取视频失败');
}
