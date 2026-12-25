import {
  type Overrides,
  proxyLabels,
  type Routing,
  type SiteLine,
  ttlLabels,
} from '@/lib/deployment';
import { ping } from '@/lib/site-lines';

export const DEPLOYMENT_GROUPS = {
  lines: '访问线路',
  pool: 'Upstash 缓存池',
  proxies: '独立代理',
} as const;

export const ROUTING_TIME_LABELS = {
  samples: '采样次数',
  timeout: '超时 (ms)',
  validMinutes: '有效期 (分)',
  fasterMs: '快于当前 (ms)',
  fasterPercent: '快于当前 (%)',
  cooldownMinutes: '冷却 (分)',
} as const;

export const CACHE_PREFIX_NAMES = {
  image: '图片',
  logo: '台标',
  'detail:': '影视详情',
  'metadata:': '影视资料',
  'search-': '搜索',
  'suggestions:': '搜索建议',
  'guest-home-rows': '访客首页',
  home: '首页推荐',
  'live:channels:': '直播与节目单',
  'source-browser:categories': '分类',
  'source-browser:lists': '分类列表',
} as const;

export const DEPLOYMENT_UI = {
  grid: 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3',
  button:
    'rounded-lg border border-gray-400/40 px-3 py-1.5 hover:bg-emerald-500/10',
  primary:
    'rounded-lg bg-emerald-600 px-4 py-2 text-white hover:bg-emerald-700',
  section: 'space-y-3 rounded-xl border border-gray-400/25 p-4',
} as const;

export const formatDeploymentTime = (time?: number) =>
  time ? new Date(time).toLocaleString() : '暂无';

export function buildPolicyOverrides(form: FormData, unit: number): Overrides {
  const policy: Overrides = { allow: {}, ttl: {} };
  if (form.get('cache')) {
    policy.cache = form.get('cache') as Overrides['cache'];
  }
  if (form.get('concurrency')) {
    policy.concurrency = Number(form.get('concurrency'));
  }
  for (const key of Object.keys(proxyLabels) as (keyof typeof proxyLabels)[]) {
    const value = form.get(`allow-${key}`);
    if (value) {
      policy.allow![key] = value === 'on';
    }
  }
  for (const key of Object.keys(ttlLabels) as (keyof typeof ttlLabels)[]) {
    const value = form.get(key);
    if (value) {
      policy.ttl![key] = Math.round(Number(value) * unit);
    }
  }
  return policy;
}

export function buildRoutingConfig(base: Routing, form: FormData): Routing {
  const routing: Routing = {
    ...base,
    auto: form.has('auto'),
    strategy: form.get('strategy') as Routing['strategy'],
  };
  for (const key of Object.keys(
    ROUTING_TIME_LABELS,
  ) as (keyof typeof ROUTING_TIME_LABELS)[]) {
    routing[key] = Number(form.get(key));
  }
  return routing;
}

/** 反向检测访问线路，并支持 AbortSignal 即时清理定时器、消息监听与隐藏 iframe */
export async function verifySiteLine(
  line: SiteLine,
  signal?: AbortSignal,
): Promise<{ ms: number; proof: string }> {
  if (signal?.aborted) {
    const abortError = new Error('检测已取消');
    abortError.name = 'AbortError';
    throw abortError;
  }

  const targetOrigin = new URL(line.url).origin;
  const checkUrl = new URL('/api/line-check', line.url);
  checkUrl.searchParams.set('from', location.origin);
  const ms = await ping(line, 5000);

  if (signal?.aborted) {
    const abortError = new Error('检测已取消');
    abortError.name = 'AbortError';
    throw abortError;
  }

  const proof = await new Promise<string>((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      signal?.removeEventListener('abort', handleAbort);
      frame.remove();
    };

    const handleAbort = () => {
      finish();
      const abortError = new Error('检测已取消');
      abortError.name = 'AbortError';
      reject(abortError);
    };

    const receive = (event: MessageEvent) => {
      if (
        event.origin === targetOrigin &&
        event.source === frame.contentWindow &&
        event.data?.verified === line.id &&
        typeof event.data.proof === 'string'
      ) {
        finish();
        resolve(event.data.proof);
      }
    };

    const timer = setTimeout(() => {
      finish();
      reject(new Error('反向检测失败，请先登记本站并等待配置同步'));
    }, 7000);

    window.addEventListener('message', receive);
    signal?.addEventListener('abort', handleAbort, { once: true });
    frame.src = checkUrl.toString();
    document.body.appendChild(frame);
  });

  return { ms, proof };
}
