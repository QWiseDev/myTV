import type { PublicRoutes, Routing, SiteLine } from './deployment';
export const linesChanged = 'mytv:lines-changed';
export type Sample = {
  success: number;
  attempts: number;
  ms: number | null;
  failures: number;
  at: number;
  reason?: string;
};
export type Results = Record<string, Sample>;
type Line = PublicRoutes['lines'][number];
export async function ping(line: SiteLine, timeout: number) {
  const start = performance.now();
  const response = await fetch(line.url + '/api/ping', {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    priority: 'high',
    signal: AbortSignal.timeout(timeout),
  } as RequestInit);
  if (
    !response.ok ||
    !response.headers.get('content-type')?.includes('application/json')
  )
    throw new Error('响应异常');
  const data = await response.json();
  if (data.ok !== true || data.nodeId !== line.node)
    throw new Error('节点不匹配');
  return Math.round(performance.now() - start);
}
export async function measure(line: SiteLine, rules: Routing): Promise<Sample> {
  const values: number[] = [];
  let failures = 0;
  let reason = '';
  for (let i = 0; i < rules.samples; i++) {
    try {
      values.push(await ping(line, rules.timeout));
      failures = 0;
    } catch (error) {
      failures++;
      reason =
        error instanceof Error && error.name === 'TimeoutError'
          ? '超时'
          : error instanceof Error && error.message === '节点不匹配'
            ? error.message
            : '无法连接';
    }
  }
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const ms = values.length
    ? Math.round(
        (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2,
      )
    : null;
  return {
    success: values.length,
    attempts: rules.samples,
    ms,
    failures,
    at: Date.now(),
    reason,
  };
}
export function rankLines(
  routes: PublicRoutes,
  results: Results,
  current?: Line,
  cooling = false,
) {
  const rules = routes.routing;
  const here = current && results[current.id];
  const healthy = here && here.failures < 2 && here.success > here.attempts / 2;
  if (
    current &&
    (!here || (!healthy && here.failures < 2) || (healthy && cooling))
  )
    return [];
  const candidates = routes.lines.filter((line) => {
    const result = results[line.id];
    return (
      line.enabled &&
      line.verified &&
      line.probe &&
      line.automatic &&
      result?.ms != null &&
      result.success > result.attempts / 2
    );
  });
  const speed = (a: Line, b: Line) =>
    results[b.id].success - results[a.id].success ||
    results[a.id].ms! - results[b.id].ms! ||
    a.priority - b.priority;
  candidates.sort((a, b) => {
    if (rules.strategy === 'priority')
      return a.priority - b.priority || speed(a, b);
    if (rules.strategy === 'backup')
      return (
        Number(b.mode === 'full') - Number(a.mode === 'full') || speed(a, b)
      );
    return speed(a, b);
  });
  if (rules.strategy === 'docker' && candidates.length) {
    const best = results[candidates[0].id];
    const idx = candidates.findIndex(
      (line) =>
        line.mode === 'full' &&
        results[line.id].success === best.success &&
        results[line.id].ms! <= best.ms! + 50,
    );
    if (idx > 0) candidates.unshift(...candidates.splice(idx, 1));
  }
  const index = candidates.findIndex((line) => line.id === current?.id);
  const targets =
    healthy && index >= 0
      ? candidates.slice(0, index)
      : candidates.filter((line) => line.id !== current?.id);
  if (!healthy || rules.strategy === 'priority' || rules.strategy === 'backup')
    return targets;
  return targets.filter((line) => {
    const saving = here.ms! - results[line.id].ms!;
    return (
      saving >= rules.fasterMs && saving * 100 >= here.ms! * rules.fasterPercent
    );
  });
}
export function destination(line: SiteLine, from: URL, manual: boolean) {
  const target = new URL(line.url);
  const allowed = [
    '/',
    '/play',
    '/search',
    '/history',
    '/source-browser',
    '/douban',
    '/live',
    '/login',
  ];
  if (allowed.includes(from.pathname)) target.pathname = from.pathname;
  if (target.pathname !== '/') {
    for (const key of ['title', 'stitle', 'q']) {
      const value = from.searchParams.get(key);
      if (value && /^[\p{L}\p{N} .·_-]{1,120}$/u.test(value))
        target.searchParams.set(key, value);
    }
    for (const key of [
      'source',
      'id',
      'fid',
      'fsource',
      'episode',
      'index',
      'year',
      'douban_id',
      'stype',
      'group',
      'type',
      'type_id',
      'channel',
    ]) {
      const value = from.searchParams.get(key);
      if (value && /^[\w.-]{1,120}$/.test(value))
        target.searchParams.set(key, value);
    }
  }
  target.searchParams.set('tv_line', line.id);
  if (manual) target.searchParams.set('tv_fixed', '1');
  return target.href;
}
