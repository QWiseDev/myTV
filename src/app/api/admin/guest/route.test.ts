/** @jest-environment node */

import type { NextRequest } from 'next/server';

const mockRequireAdmin = jest.fn();
const mockSaveAdminConfig = jest.fn();
const mockClearConfigCache = jest.fn();
const mockDeleteCache = jest.fn();

jest.mock('@/lib/admin-auth', () => ({
  requireAdmin: mockRequireAdmin,
}));

jest.mock('@/lib/db', () => ({
  db: {
    saveAdminConfig: mockSaveAdminConfig,
    deleteCache: mockDeleteCache,
  },
}));

jest.mock('@/lib/config', () => ({
  clearConfigCache: mockClearConfigCache,
}));

const primitives = jest.requireActual(
  'next/dist/compiled/@edge-runtime/primitives',
);

let POST: typeof import('./route').POST;

function createJsonRequest(body: unknown): NextRequest {
  return new Request('http://localhost/api/admin/guest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

const ADMIN_CONFIG = {
  SourceConfig: [
    { key: 'mtzy.me', name: '奶茶', disabled: false },
    { key: 'bfzy.tv', name: '暴风', disabled: true },
    { key: 'jp98.vip', name: '黄果', disabled: false, adult: true },
    { key: 'gone.example', name: '已删源', disabled: false },
  ],
  GuestConfig: { enabled: true, sources: [] },
};

beforeAll(async () => {
  global.Headers = primitives.Headers;
  global.Request = primitives.Request;
  global.Response = primitives.Response;
  ({ POST } = await import('./route'));
});

beforeEach(() => {
  mockRequireAdmin.mockReset().mockResolvedValue({
    username: 'admin',
    role: 'owner',
    // 深拷贝：路由会原地改写 adminConfig.GuestConfig，避免用例间互相污染
    config: JSON.parse(JSON.stringify(ADMIN_CONFIG)),
  });
  mockSaveAdminConfig.mockReset().mockResolvedValue(undefined);
  mockClearConfigCache.mockReset();
  mockDeleteCache.mockReset().mockResolvedValue(undefined);
});

it('未通过管理员鉴权时直接返回鉴权响应', async () => {
  const denied = new Response('Unauthorized', { status: 401 });
  mockRequireAdmin.mockResolvedValueOnce({ response: denied });

  const response = await POST(
    createJsonRequest({ enabled: true, sources: [] }),
  );
  expect(response?.status).toBe(401);
  expect(mockSaveAdminConfig).not.toHaveBeenCalled();
});

it.each([
  ['enabled 缺失', { sources: [] }],
  ['enabled 非布尔', { enabled: 'yes', sources: [] }],
  ['sources 非数组', { enabled: true, sources: 'mtzy.me' }],
])('拒绝非法参数（%s）', async (_label, body) => {
  const response = await POST(createJsonRequest(body));
  expect(response?.status).toBe(400);
  expect(mockSaveAdminConfig).not.toHaveBeenCalled();
  expect(mockClearConfigCache).not.toHaveBeenCalled();
});

it('保存访客配置并过滤未知与成人源 key', async () => {
  const response = await POST(
    createJsonRequest({
      enabled: true,
      sources: [
        ' mtzy.me ',
        'mtzy.me',
        'unknown.example',
        'jp98.vip',
        'bfzy.tv',
        '',
        42 as unknown as string,
      ],
    }),
  );
  expect(response?.status).toBe(200);

  expect(mockSaveAdminConfig).toHaveBeenCalledTimes(1);
  const saved = mockSaveAdminConfig.mock.calls[0][0];
  expect(saved.GuestConfig).toEqual({
    enabled: true,
    // trim + 去重 + 过滤未知/成人源 key；已禁用常规源保留（运行时按可用源过滤）
    sources: ['mtzy.me', 'bfzy.tv'],
  });
  expect(mockClearConfigCache).toHaveBeenCalledTimes(1);
  expect(mockDeleteCache).toHaveBeenCalledWith('guest-home-rows');
});

it.each([
  ['畸形 JSON', '{bad json'],
  ['null 请求体', 'null'],
  ['数组请求体', '[]'],
])('拒绝非法请求体并返回 400（%s）', async (_label, rawBody) => {
  const req = new Request('http://localhost/api/admin/guest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: rawBody,
  }) as unknown as NextRequest;

  const response = await POST(req);
  expect(response?.status).toBe(400);
  expect(mockSaveAdminConfig).not.toHaveBeenCalled();
});

it('关闭访客访问同样生效', async () => {
  const response = await POST(
    createJsonRequest({ enabled: false, sources: [] }),
  );
  expect(response?.status).toBe(200);
  expect(mockSaveAdminConfig).toHaveBeenCalledWith({
    ...ADMIN_CONFIG,
    GuestConfig: { enabled: false, sources: [] },
  });
});

it('超过访客源上限时拒绝保存', async () => {
  const sources = Array.from({ length: 21 }, (_, i) => `s${i}`);
  // 上限校验只统计存在于 SourceConfig 的 key，故预置足量源
  mockRequireAdmin.mockResolvedValueOnce({
    username: 'admin',
    role: 'owner',
    config: {
      SourceConfig: sources.map((key) => ({ key, name: key })),
      GuestConfig: { enabled: true, sources: [] },
    },
  });

  const response = await POST(createJsonRequest({ enabled: true, sources }));
  expect(response?.status).toBe(400);
  expect(mockSaveAdminConfig).not.toHaveBeenCalled();
});

it('保存成功但聚合缓存清理失败不阻塞响应', async () => {
  mockDeleteCache.mockRejectedValueOnce(new Error('redis down'));

  const response = await POST(
    createJsonRequest({ enabled: true, sources: ['mtzy.me'] }),
  );
  expect(response?.status).toBe(200);
  expect(mockSaveAdminConfig).toHaveBeenCalledTimes(1);
});
