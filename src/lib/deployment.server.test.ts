/** @jest-environment node */
import { randomUUID } from 'node:crypto';

import { GET as image } from '@/app/api/image-proxy/route';
import { GET as lineCheck } from '@/app/api/line-check/route';
import { GET as getLines } from '@/app/api/lines/route';
import { GET as getPing } from '@/app/api/ping/route';

import {
  poolKey,
  publishSnapshots,
  readPublished,
  withPool,
} from './cache-pool.server';
import {
  effectivePolicy,
  initialDeployment,
  type SnapshotPointer,
} from './deployment';
import {
  canCompute,
  decryptToken,
  deployment,
  encryptToken,
  policy,
  saveDeployment,
  type StoredDeployment,
} from './deployment.server';
import {
  adminView,
  changeDeployment,
  normalizeOrigin,
} from './deployment-admin.server';
import { clearDetails, readDetail } from './detail-cache.server';
import { getDetailFromApi } from './downstream';
import {
  authorizeMedia,
  localMediaUrl,
  playbackRoutes,
  signedMediaUrl,
} from './media-routes.server';

const mockStore = new Map<string, unknown>();
let mockConfig: StoredDeployment;
const mockSnapshots: Record<string, SnapshotPointer> = {};
const mockCore = {
  readDeploymentValue: async () => structuredClone(mockConfig),
  updateDeployment: async (version: number, next: StoredDeployment) => {
    if (version !== mockConfig.version) return false;
    mockConfig = structuredClone(next);
    return true;
  },
  readDeploymentHash: async (name: string) =>
    name === 'snapshots'
      ? structuredClone(mockSnapshots)
      : name === 'nodes'
        ? { docker: { mode: 'full' }, edge: { mode: 'lite' } }
        : {},
  writeDeploymentField: jest.fn(),
  commitSnapshot: async (
    key: string,
    pointer: SnapshotPointer,
    version: number,
  ) => {
    if (
      version !== mockConfig.version ||
      mockSnapshots[key]?.version >= pointer.version
    )
      return false;
    mockSnapshots[key] = pointer;
    return true;
  },
};
jest.mock('./db', () => ({
  db: {
    coreStorage: () => mockCore,
    getCache: async (key: string) => mockStore.get(key),
    setCache: async (key: string, value: unknown) => mockStore.set(key, value),
  },
}));
jest.mock('./downstream', () => ({ getDetailFromApi: jest.fn() }));
jest.mock('./user-access', () => ({
  requireActiveUser: async () => ({
    response: new Response(null, { status: 401 }),
  }),
}));
jest.mock('./config', () => ({ getConfig: async () => ({}) }));
let mockOffline = '';
jest.mock('@upstash/redis', () => ({
  Redis: class {
    store = new Map<string, string>();
    url: string;
    constructor({ url }: { url: string }) {
      this.url = url;
    }
    get(key: string) {
      if (this.url === mockOffline) throw new Error('quota');
      return this.store.get(key);
    }
    mget(...keys: string[]) {
      return keys.map((key) => this.get(key));
    }
    set(key: string, value: string) {
      if (this.url === mockOffline) throw new Error('quota');
      this.store.set(key, value);
    }
    pipeline() {
      return {
        set: this.set.bind(this),
        expire: jest.fn(),
        exec: async () => [],
      };
    }
  },
}));
const instances = ['main', 'backup', 'empty'].map((id, priority) => ({
  id,
  name: id,
  enabled: true,
  priority,
  url: 'https://' + id + '.upstash.io',
}));
const env = process.env;
beforeEach(async () => {
  process.env = {
    ...env,
    POOL_ENCRYPTION_KEY: randomUUID(),
    PASSWORD: randomUUID(),
    NODE_ID: 'docker',
    SERVER_MODE: 'full',
  };
  mockOffline = '';
  mockStore.clear();
  clearDetails();
  mockConfig = {
    ...initialDeployment,
    executor: 'docker',
    version: (mockConfig?.version ?? 0) + 1,
    pool: instances,
    active: 'main',
    standby: 'backup',
    secrets: Object.fromEntries(
      instances.map((item) => [item.id, encryptToken(item.id, randomUUID())]),
    ),
  };
  await deployment(true);
});
afterEach(() => {
  process.env = env;
  jest.restoreAllMocks();
});

test('版本冲突不能覆盖配置，凭证绑定实例且后台隐藏密文', async () => {
  const current = await deployment();
  const secret = randomUUID();
  current.secrets.main = encryptToken('main', secret);
  expect(decryptToken(current, 'main')).toBe(secret);
  expect(JSON.stringify(await adminView(current))).not.toContain(
    current.secrets.main,
  );
  expect(await saveDeployment({ ...current, intervalMinutes: 7 })).toBe(true);
  expect(await saveDeployment({ ...current, intervalMinutes: 2 })).toBe(false);
  expect((await deployment(true)).intervalMinutes).toBe(7);
});
test('轻量节点关闭批量执行和视频转发，节点覆盖优先于全局', async () => {
  process.env.SERVER_MODE = 'lite';
  process.env.NODE_ID = 'edge';
  expect(await canCompute(true)).toBe(false);
  expect((await policy()).allow).toMatchObject({
    segment: false,
    mp4: false,
    live: false,
    m3u8: true,
  });
  const config = {
    ...mockConfig,
    global: { allow: { live: true, mp4: true } },
    overrides: { edge: { allow: { mp4: false } } },
  };
  expect(effectivePolicy(config, 'edge', 'lite').allow).toMatchObject({
    live: true,
    mp4: false,
  });
  expect(
    await playbackRoutes('s', 'https://media.example/a.m3u8', 'ua', true, true),
  ).toEqual([]);
});
test('快照半途失败仍可读旧版，切库拒绝空库，额度耗尽切到热备', async () => {
  const [main, backup] = instances;
  await publishSnapshots(
    new Map([
      ['home', 'v1'],
      ['live', 'a'],
    ]),
  );
  const first = mockSnapshots[poolKey(main)];
  mockOffline = main.url;
  await expect(
    publishSnapshots(
      new Map([
        ['home', 'v2'],
        ['live', 'a'],
      ]),
    ),
  ).rejects.toThrow();
  expect(mockSnapshots[poolKey(main)]).toEqual(first);
  expect(mockSnapshots[poolKey(backup)].version).toBeGreaterThan(first.version);
  mockOffline = '';
  expect(await readPublished('home')).toEqual('v1');
  expect(await readPublished('miss')).toBeNull();
  expect(mockConfig.active).toBe('main');
  await expect(
    changeDeployment(mockConfig, {
      action: 'activate',
      kind: 'pool',
      id: 'empty',
    } as Parameters<typeof changeDeployment>[1]),
  ).rejects.toThrow('完整快照');
  mockOffline = main.url;
  expect(await readPublished('home')).toBe('v2');
  expect(mockConfig.active).toBe('backup');
  expect(await withPool(async (_, instance) => instance.id)).toBe('backup');
});
test('公开清单排除待验证线路，跨域探测按来源授权，拒绝非公开地址', async () => {
  const lines = instances.map((item, i) => ({
    ...item,
    node: 'docker',
    verified: i === 0,
    enabled: i === 0,
    automatic: true,
    probe: true,
  }));
  await saveDeployment({ ...mockConfig, lines });
  const response = await getLines(new Request('https://app.example/api/lines'));
  const data = await response.json();
  expect(data.lines).toHaveLength(1);
  expect(data.secrets).toBeUndefined();
  const check = await lineCheck(
    new Request(lines[1].url + '/api/line-check?from=' + lines[0].url),
  );
  const proof = (await check.text()).match(/proof:"([\w-]+)"/)?.[1];
  expect(proof).toBeTruthy();
  const action = {
    action: 'verify',
    kind: 'lines',
    id: lines[1].id,
    proof,
  } as Parameters<typeof changeDeployment>[1];
  await expect(
    changeDeployment(mockConfig, { ...action, id: lines[2].id }, lines[0].url),
  ).rejects.toThrow('线路验证');
  const next = await changeDeployment(mockConfig, action, lines[0].url);
  expect(next.lines[1].enabled).toBe(true);
  const ping = (origin: string) =>
    getPing(
      new Request('https://app.example/api/ping', { headers: { origin } }),
    );
  expect((await ping('https://unknown.example')).status).toBe(403);
  const ok = await ping(lines[1].url);
  expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(lines[1].url);
  expect(ok.headers.get('Cache-Control')).toContain('no-store');
  expect(await ok.json()).toEqual({ ok: true, nodeId: 'docker' });
  await expect(normalizeOrigin('https://127.0.0.1', 'lines')).rejects.toThrow();
  await expect(normalizeOrigin('http://127.0.0.1', 'lines')).rejects.toThrow();
});
test('独立代理按优先级在自身代理之前，点播票据绑定 URL', async () => {
  const proxies = instances
    .slice(0, 2)
    .reverse()
    .map((item) => ({ ...item, nodes: ['docker'] }));
  await saveDeployment({ ...mockConfig, proxies });
  const url = 'https://media.example/a.m3u8';
  const routes = await playbackRoutes('s', url, 'ua', true, true);
  expect(
    routes.map((value) =>
      new URL(value, 'https://app.example').searchParams.get('via'),
    ),
  ).toEqual(['main', 'backup', 'self']);
  const signed = localMediaUrl(
    'https://app.example/api/proxy',
    'segment',
    new URLSearchParams({ url, kind: 'vod' }),
  );
  expect(await authorizeMedia(new Request(signed))).toEqual({ username: null });
  const forged = new URL(signed);
  forged.searchParams.set('url', 'https://media.example/b');
  expect((await authorizeMedia(new Request(forged))).response?.status).toBe(
    403,
  );
  // 独立分片代理：点播签名有效期 4 小时（避免长剧 15 分钟后 403），直播保持 15 分钟
  const nowSec = Math.floor(Date.now() / 1000);
  const vodSigned = new URL(
    signedMediaUrl(
      { baseUrl: 'https://seg.example', token: 'secret' },
      'https://media.example/ep1.ts',
      'Mozilla/5.0',
      true,
    ),
  );
  const liveSigned = new URL(
    signedMediaUrl(
      { baseUrl: 'https://seg.example', token: 'secret' },
      'https://media.example/live.ts',
      'Mozilla/5.0',
      false,
    ),
  );
  expect(
    Number(vodSigned.searchParams.get('expires')) - nowSec,
  ).toBeGreaterThanOrEqual(4 * 60 * 60 - 5);
  expect(
    Number(liveSigned.searchParams.get('expires')) - nowSec,
  ).toBeLessThanOrEqual(905);
});
test('图片先检查节点权限，缓存按写入时间套用最新策略', async () => {
  const upstream = jest
    .spyOn(global, 'fetch')
    .mockImplementation(
      async () =>
        new Response('photo', { headers: { 'Content-Type': 'image/jpeg' } }),
    );
  const request = new Request(
    'https://app.example/api/image-proxy?url=https://img1.doubanio.com/test.jpg',
  );
  const now = Date.now();
  expect(await (await image(request)).text()).toBe('photo');
  jest.spyOn(Date, 'now').mockReturnValue(now + 7200000);
  expect(await (await image(request)).text()).toBe('photo');
  expect(upstream).toHaveBeenCalledTimes(1);
  await saveDeployment({ ...mockConfig, global: { ttl: { image: 60 } } });
  expect(await (await image(request)).text()).toBe('photo');
  await saveDeployment({ ...mockConfig, global: { allow: { image: false } } });
  expect((await image(request)).status).toBe(403);
  expect(upstream).toHaveBeenCalledTimes(2);
});
test('详情从数据库恢复，策略缩短即时生效，空地址不覆盖旧值', async () => {
  const site = { name: 's', api: 'https://s.example', key: 's' };
  const upstream = jest.mocked(getDetailFromApi);
  const data = {
    type_name: '电影',
    episodes: ['https://media.example/movie.mp4'],
  } as Awaited<ReturnType<typeof getDetailFromApi>>;
  upstream.mockReset().mockResolvedValue(data);
  const first = await readDetail(site, '1');
  clearDetails();
  expect(await readDetail(site, '1')).toEqual(first);
  expect(upstream).toHaveBeenCalledTimes(1);
  upstream.mockResolvedValueOnce({ ...data, episodes: [] });
  await expect(readDetail(site, '1', true)).rejects.toThrow();
  expect(await readDetail(site, '1')).toEqual(first);
  await saveDeployment({ ...mockConfig, global: { ttl: { finished: 1 } } });
  jest.spyOn(Date, 'now').mockReturnValue(first.written + 2000);
  await readDetail(site, '1');
  expect(upstream).toHaveBeenCalledTimes(3);
});
