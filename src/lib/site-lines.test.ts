/** @jest-environment node */
import { initialDeployment, type PublicRoutes } from './deployment';
import { destination, measure, rankLines, type Sample } from './site-lines';
const [cf, jp, vercel] = ['cf', 'jp', 'vercel'].map((id, index) => ({
  id,
  name: id,
  url: 'https://' + id + '.example.com',
  node: index < 2 ? 'docker-main' : 'vercel-01',
  mode: index < 2 ? ('full' as const) : ('lite' as const),
  priority: index,
  enabled: true,
  verified: true,
  probe: true,
  automatic: true,
}));
const routes: PublicRoutes = {
  version: 1,
  lines: [cf, jp, vercel],
  routing: { ...initialDeployment.routing, auto: true },
};
function sample(ms: number | null, success = 3): Sample {
  return { ms, success, attempts: 3, at: Date.now(), failures: 3 - success };
}
test('健康线路需要同时达到相对、绝对门槛，冷却期间不跳转', () => {
  expect(rankLines(routes, { cf: sample(100), jp: sample(90) }, cf)).toEqual(
    [],
  );
  expect(rankLines(routes, { cf: sample(300), jp: sample(240) }, cf)).toEqual(
    [],
  );
  const results = { cf: sample(300), jp: sample(80), vercel: sample(30, 2) };
  expect(rankLines(routes, results, cf)).toEqual([jp]);
  expect(rankLines(routes, results, cf, true)).toEqual([]);
  expect(
    rankLines(
      routes,
      { cf: sample(null, 0), jp: sample(100, 1), vercel: sample(80) },
      cf,
      true,
    ),
  ).toEqual([vercel]);
});
test.each([
  ['priority', cf],
  ['speed', vercel],
  ['docker', jp],
  ['backup', jp],
] as const)('三域名策略 %s', (strategy, best) => {
  const config = { ...routes, routing: { ...routes.routing, strategy } };
  expect(
    rankLines(config, {
      cf: sample(300),
      jp: sample(110),
      vercel: sample(80),
    })[0],
  ).toEqual(best);
});
test('跳转仅携带站内参数和手动选择标记', () => {
  const link = new URL(
    destination(
      jp,
      new URL(
        'https://cf.example.com/play?id=7&episode=3&source=a&redirect=https://invalid.example&url=media&token=abc&sig=abc#abc',
      ),
      true,
    ),
  );
  expect(link.origin).toBe(jp.url);
  expect(link.pathname).toBe('/play');
  expect(Object.fromEntries(link.searchParams)).toEqual({
    source: 'a',
    id: '7',
    episode: '3',
    tv_line: 'jp',
    tv_fixed: '1',
  });
  expect(link.hash).toBe('');
});
test('过滤挑战页和错误节点，探测不发凭证、不跟随跳转', async () => {
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(new Response('<html>'))
    .mockResolvedValueOnce(Response.json({ ok: true, nodeId: 'wrong' }))
    .mockResolvedValueOnce(Response.json({ ok: true, nodeId: cf.node }));
  try {
    const data = await measure(cf, routes.routing);
    expect(data.success).toBe(1);
    expect(data.ms).toEqual(expect.any(Number));
    expect(fetchMock).toHaveBeenCalledWith(
      cf.url + '/api/ping',
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      }),
    );
    expect(rankLines(routes, { cf: data })).toEqual([]);
  } finally {
    fetchMock.mockRestore();
  }
});
