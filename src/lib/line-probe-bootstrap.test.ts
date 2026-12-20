import { initialDeployment, type PublicRoutes } from './deployment';
import {
  buildLineProbeScript,
  EARLY_LINE_PROBE_KEY,
  getEarlyLineProbe,
} from './line-probe-bootstrap';

const baseLines: PublicRoutes['lines'] = [
  location.origin,
  'https://jp.example.com',
  'https://v.example.com',
].map((url, i) => ({
  id: String(i),
  name: ['优选', '直连', '备用'][i],
  url,
  node: i === 2 ? 'lite' : 'docker',
  probe: true,
  automatic: true,
  verified: true,
  enabled: true,
  priority: i,
  mode: i === 2 ? 'lite' : 'full',
}));

const baseRoutes: PublicRoutes = {
  version: 1,
  lines: baseLines,
  routing: initialDeployment.routing,
};

const originalFetch = global.fetch;

function runScript(routes: PublicRoutes | null, authDomain?: string) {
  const code = buildLineProbeScript(routes, authDomain);
  new Function(code)();
  const probe = getEarlyLineProbe();
  if (!probe) throw new Error('early probe did not initialize');
  return probe;
}

beforeEach(() => {
  delete window[EARLY_LINE_PROBE_KEY];
  localStorage.clear();
  document.cookie = 'user_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  document.cookie = 'auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  document.cookie =
    'mytv_session=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  document.cookie =
    'mytv_signed_out=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  history.replaceState(null, '', '/');
  const origError = console.error;
  jest.spyOn(console, 'error').mockImplementation((...args) => {
    if (String(args[0]).includes('Not implemented: navigation')) return;
    origError(...args);
  });
});

afterEach(() => {
  delete window[EARLY_LINE_PROBE_KEY];
  global.fetch = originalFetch;
  localStorage.clear();
  jest.restoreAllMocks();
  jest.useRealTimers();
  history.replaceState(null, '', '/');
});

test('使用 SSR 预置线路立即高优先级复测并跳转，不额外请求 /api/lines', async () => {
  const now = Date.now();
  localStorage.setItem(
    'mytv:latency',
    JSON.stringify({
      version: 1,
      values: {
        '0': { ms: 300, success: 3, attempts: 3, failures: 0, at: now },
        '1': { ms: 60, success: 3, attempts: 3, failures: 0, at: now },
        '2': { ms: 180, success: 3, attempts: 3, failures: 0, at: now },
      },
    }),
  );
  const requested: Array<{ url: string; priority?: string }> = [];
  global.fetch = jest.fn(async (input, init) => {
    const url = String(input);
    requested.push({
      url,
      priority: (init as RequestInit & { priority?: string })?.priority,
    });
    const line = baseLines.find((item) => url === item.url + '/api/ping');
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true, nodeId: line?.node }),
    } as unknown as Response;
  });

  const probe = runScript(baseRoutes);
  await probe.done;

  expect(requested).toEqual([
    { url: 'https://jp.example.com/api/ping', priority: 'high' },
  ]);
  expect(probe.redirecting).toBe(true);
  expect(probe.redirectTarget).toBe('https://jp.example.com/?tv_line=1');
});

test('首访存在慢死第三条线路时，优胜线路确认后提前跳转而不苦等超时', async () => {
  let perfNow = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => perfNow);
  let resolveDeadLine: (() => void) | undefined;

  global.fetch = jest.fn(async (input) => {
    const url = String(input);
    if (url === baseLines[0].url + '/api/ping') {
      perfNow += 320;
      return {
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({ ok: true, nodeId: 'docker' }),
      } as unknown as Response;
    }
    if (url === baseLines[1].url + '/api/ping') {
      perfNow += 40;
      return {
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({ ok: true, nodeId: 'docker' }),
      } as unknown as Response;
    }
    if (url === baseLines[2].url + '/api/ping') {
      const deadCalls = jest
        .mocked(global.fetch)
        .mock.calls.filter(
          ([u]) => String(u) === baseLines[2].url + '/api/ping',
        ).length;
      if (deadCalls === 1) {
        throw new Error('network error');
      }
      // 模拟第 2 次探测长期卡死
      await new Promise<void>((resolve) => {
        resolveDeadLine = resolve;
      });
      throw new Error('network error');
    }
    throw new Error('unexpected url: ' + url);
  });

  const probe = runScript(baseRoutes);
  // 死链第 1 次失败后最大成功数 2 < 优胜线路 3，应立即完成提前跳转，无需等待第 2 次卡死探测
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(probe.redirecting).toBe(true);
  expect(probe.redirectTarget).toBe('https://jp.example.com/?tv_line=1');

  resolveDeadLine?.();
  await probe.done;
});

test('无 SSR 预置线路时回退到高优先级 /api/lines 请求', async () => {
  const fetchMock = jest.fn(async (input) => {
    const url = String(input);
    const line = baseLines.find((item) => url === item.url + '/api/ping');
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => (line ? { ok: true, nodeId: line.node } : baseRoutes),
    } as unknown as Response;
  });
  global.fetch = fetchMock;

  const probe = runScript(null);
  await probe.done;

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/lines',
    expect.objectContaining({
      cache: 'no-store',
      redirect: 'error',
      priority: 'high',
    }),
  );
  expect(probe.routes?.lines).toHaveLength(3);
});

test('播放页仅复用缓存不发起探测，登录页和未共享登录态不自动跳转', async () => {
  const fetchMock = jest.fn(async (input) => {
    const url = String(input);
    const line = baseLines.find((item) => url === item.url + '/api/ping');
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true, nodeId: line?.node }),
    } as unknown as Response;
  });
  global.fetch = fetchMock;

  history.replaceState(null, '', '/play?id=7');
  const playProbe = runScript(baseRoutes);
  await playProbe.done;
  expect(fetchMock).not.toHaveBeenCalled();
  expect(playProbe.redirecting).toBe(false);

  delete window[EARLY_LINE_PROBE_KEY];
  history.replaceState(null, '', '/');
  document.cookie = `user_auth=${encodeURIComponent(JSON.stringify({ username: 'u', timestamp: Date.now() }))}; path=/`;
  const now = Date.now();
  localStorage.setItem(
    'mytv:latency',
    JSON.stringify({
      version: 1,
      values: {
        '0': { ms: 300, success: 3, attempts: 3, failures: 0, at: now },
        '1': { ms: 60, success: 3, attempts: 3, failures: 0, at: now },
      },
    }),
  );
  const authProbe = runScript(baseRoutes);
  await authProbe.done;
  expect(authProbe.redirecting).toBe(false);
});

test('落地参数自动清理并阻止重复跳转，内联脚本转义危险标签字符', async () => {
  const script = buildLineProbeScript({
    ...baseRoutes,
    lines: [{ ...baseLines[0], name: '</script><script>alert(1)</script>' }],
  });
  expect(script).not.toContain('</script>');

  history.replaceState(null, '', '/?tv_line=0&tv_fixed=1');
  global.fetch = jest.fn(async (input) => {
    const url = String(input);
    const line = baseLines.find((item) => url === item.url + '/api/ping');
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true, nodeId: line?.node }),
    } as unknown as Response;
  });

  const probe = runScript(baseRoutes);
  await probe.done;

  expect(location.search).toBe('');
  expect(probe.landed).toBe(true);
  expect(localStorage.getItem('mytv:line')).toBe('0');
  expect(probe.redirecting).toBe(false);
});

test('已固定目标线路完成探测后立即跳转，不等待其他慢线路', async () => {
  localStorage.setItem('mytv:line', '1');
  const releaseSlow: Array<() => void> = [];
  global.fetch = jest.fn(async (input) => {
    const url = String(input);
    if (url === baseLines[1].url + '/api/ping') {
      return {
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({ ok: true, nodeId: 'docker' }),
      } as unknown as Response;
    }
    await new Promise<void>((resolve) => {
      releaseSlow.push(resolve);
    });
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true, nodeId: 'docker' }),
    } as unknown as Response;
  });

  const probe = runScript(baseRoutes);
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(probe.redirecting).toBe(true);
  expect(probe.redirectTarget).toBe(
    'https://jp.example.com/?tv_line=1&tv_fixed=1',
  );

  releaseSlow.forEach((fn) => fn());
  await probe.done;
});
