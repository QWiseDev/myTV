/** @jest-environment node */
import { NextRequest } from 'next/server';

import type { AdminConfig } from '@/lib/admin.types';
import { getConfig } from '@/lib/config';
import { fetchDecodedConfigSubscription } from '@/lib/config-subscription';
import { db } from '@/lib/db';
import { initialDeployment, type TaskStatus } from '@/lib/deployment';
import { probeSourceCapabilities } from '@/lib/source-browser.server';
import { safeFetch } from '@/lib/url-safety';

import { GET } from './route';

jest.mock('@/lib/cron-auth', () => ({ verifyCronAuth: () => ({ ok: true }) }));
jest.mock('@/lib/db', () => ({
  db: {
    getAdminConfig: jest.fn(),
    coreStorage: jest.fn(),
    getAllUsers: jest.fn().mockResolvedValue([]),
    compareAndSetAdminConfig: jest.fn(),
    getCache: jest.fn().mockResolvedValue(null),
    setCache: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('@/lib/guest-source', () => ({ getGuestSources: async () => [] }));
jest.mock('@/lib/guest-home.server', () => ({
  aggregateGuestHomeRows: async () => [],
  readCachedGuestHomeRows: async () => null,
}));
jest.mock('@/lib/source-browser.server', () => ({
  probeSourceCapabilities: jest.fn(),
  warmSourceBrowserSources: jest.fn(),
}));
jest.mock('@/lib/config-subscription', () => ({
  fetchDecodedConfigSubscription: jest.fn(async () =>
    JSON.stringify({
      api_site: { new: { name: '新源', api: 'https://example.test/new' } },
    }),
  ),
}));
jest.mock('@/lib/url-safety', () => ({
  ...jest.requireActual('@/lib/url-safety'),
  safeFetch: jest.fn(),
}));

let stored: AdminConfig;
const summary = {
  total: 1,
  valid: 1,
  invalid: 0,
  skipped: 0,
  written: 1,
  writeFailed: 0,
  listWriteFailed: 0,
};
const previousHealth = process.env.LIVE_HEALTH_CHECK;
beforeEach(() => {
  process.env.LIVE_HEALTH_CHECK = 'off';
  stored = {
    ConfigFile: '{}',
    ConfigSubscribtion: {
      URL: 'https://example.test/config',
      AutoUpdate: true,
      LastCheck: '',
    },
    SiteConfig: { SiteName: '原站点' },
    UserConfig: { Users: [] },
    SourceConfig: [],
    CustomCategories: [],
    LiveConfig: [],
  } as unknown as AdminConfig;
  jest
    .mocked(db.getAdminConfig)
    .mockImplementation(async () => structuredClone(stored));
  jest
    .mocked(db.compareAndSetAdminConfig)
    .mockImplementation(async (expected, next) => {
      if (expected !== JSON.stringify(stored)) return false;
      stored = structuredClone(next);
      return true;
    });
  jest.mocked(probeSourceCapabilities).mockResolvedValue(summary);
});
afterEach(() => {
  if (previousHealth === undefined) delete process.env.LIVE_HEALTH_CHECK;
  else process.env.LIVE_HEALTH_CHECK = previousHealth;
  jest.clearAllMocks();
});

it('订阅更新后直播回写遇到并发修改时保留新增片源和管理员设置', async () => {
  stored.LiveConfig = [
    { key: 'cn', name: '直播', url: 'https://example.test/tv', from: 'custom' },
  ];
  const save = jest.mocked(db.compareAndSetAdminConfig);
  const compare = save.getMockImplementation()!;
  let conflict = false;
  save.mockImplementation(async (expected, next) => {
    if (next.LiveConfig?.[0]?.channelNumber === 1 && !conflict) {
      conflict = true;
      stored.SiteConfig.SiteName = '管理员修改';
    }
    return compare(expected, next);
  });
  jest
    .mocked(safeFetch)
    .mockResolvedValue(
      new Response('#EXTM3U\n#EXTINF:-1,测试频道\nhttps://example.test/live'),
    );
  const res = await GET(new NextRequest('http://localhost/api/cron?force=1'));
  expect(res.status).toBe(200);
  expect(conflict).toBe(true);
  expect(stored.SiteConfig.SiteName).toBe('管理员修改');
  expect(stored.LiveConfig?.[0]?.channelNumber).toBe(1);
  expect(stored.SourceConfig.some((item) => item.key === 'new')).toBe(true);
  expect(stored.ConfigSubscribtion.LastCheck).toBeTruthy();
  expect(await getConfig()).toEqual(stored);
});

it('执行节点重试失败的探测时复用同周期已经成功的任务', async () => {
  const env = process.env;
  process.env = {
    ...env,
    NODE_ID: 'docker',
    SERVER_MODE: 'full',
    CACHE_STORAGE_TYPE: 'redis',
  };
  const tasks: Record<string, TaskStatus> = {};
  jest.mocked(db.coreStorage).mockReturnValue({
    readDeploymentValue: async () => ({
      ...initialDeployment,
      executor: 'docker',
    }),
    readDeploymentHash: async (name: string) =>
      name === 'tasks' ? structuredClone(tasks) : {},
    writeDeploymentField: async (
      name: string,
      key: string,
      value: TaskStatus,
    ) => {
      if (name === 'tasks') tasks[key] = value;
    },
    lease: async () => true,
  } as unknown as ReturnType<typeof db.coreStorage>);
  const time = jest.spyOn(Date, 'now').mockReturnValue(Date.now());
  try {
    jest
      .mocked(probeSourceCapabilities)
      .mockResolvedValueOnce({ ...summary, written: 0, writeFailed: 1 });
    const trigger = (query = '') =>
      GET(new NextRequest('http://localhost/api/cron' + query));
    expect((await trigger()).status).toBe(503);
    expect(tasks.subscription.success).toBeTruthy();
    expect(tasks['source-probe'].failure).toBeTruthy();
    expect((await trigger()).status).toBe(200);
    expect(tasks['source-probe'].failure).toBeUndefined();
    expect(await (await trigger('?only=source-probe')).json()).toMatchObject({
      skipped: true,
    });
    expect(probeSourceCapabilities).toHaveBeenCalledTimes(2);
    expect(fetchDecodedConfigSubscription).toHaveBeenCalledTimes(1);
  } finally {
    process.env = env;
    time.mockRestore();
  }
});

it.each(['?force=1', '?only=source-probe'])(
  '分类写失败时返回失败状态 %s',
  async (query) => {
    jest
      .mocked(probeSourceCapabilities)
      .mockResolvedValue({ ...summary, written: 0, writeFailed: 1 });
    const res = await GET(new NextRequest('http://localhost/api/cron' + query));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      success: false,
      probe: { writeFailed: 1 },
    });
    expect(stored.SourceConfig.some((item) => item.key === 'new')).toBe(
      query === '?force=1',
    );
  },
);
