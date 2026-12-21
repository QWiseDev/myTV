/** @jest-environment node */

import type { NextRequest } from 'next/server';

import type { AdminConfig, HeroBannerItem } from '@/lib/admin.types';

const mockRequireAdmin = jest.fn();
const mockMutateAdminConfig = jest.fn();
const mockClearConfigCache = jest.fn();
const mockRevalidatePath = jest.fn();

jest.mock('@/lib/admin-auth', () => ({
  requireAdmin: mockRequireAdmin,
}));

jest.mock('@/lib/config', () => ({
  mutateAdminConfig: mockMutateAdminConfig,
  clearConfigCache: mockClearConfigCache,
}));

jest.mock('next/cache', () => ({
  revalidatePath: mockRevalidatePath,
}));

let POST: typeof import('./route').POST;
let currentConfig: Partial<AdminConfig>;

function createJsonRequest(body: unknown): NextRequest {
  return new Request('http://localhost/api/admin/banner', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeAll(async () => {
  ({ POST } = await import('./route'));
});

beforeEach(() => {
  currentConfig = {
    HeroBannerConfig: [
      {
        id: 'banner_1',
        title: '置顶剧一',
        year: '2026',
        badgeLabel: '热播',
        disabled: false,
      },
      {
        id: 'banner_2',
        title: '置顶剧二',
        year: '2025',
        disabled: false,
      },
    ],
  };

  mockRequireAdmin.mockReset().mockResolvedValue({
    username: 'admin',
    role: 'owner',
    config: currentConfig,
  });

  mockMutateAdminConfig.mockReset().mockImplementation(async (mutator) => {
    await mutator(currentConfig);
    return currentConfig;
  });

  mockClearConfigCache.mockReset();
  mockRevalidatePath.mockReset();
});

it('未通过管理员鉴权时直接返回鉴权响应', async () => {
  const denied = new Response('Unauthorized', { status: 401 });
  mockRequireAdmin.mockResolvedValueOnce({ response: denied });

  const response = await POST(
    createJsonRequest({ action: 'add', title: '测试片' }),
  );
  expect(response.status).toBe(401);
  expect(mockMutateAdminConfig).not.toHaveBeenCalled();
});

it('添加自定义 Banner 并校验字段清洗', async () => {
  const response = await POST(
    createJsonRequest({
      action: 'add',
      title: '  庆余年 第二季  ',
      year: '2026',
      rate: '8.9',
      badgeLabel: '独家推荐',
      backdrop: 'https://img.example.com/backdrop.jpg',
      poster: 'https://img.example.com/poster.jpg',
      doubanId: '35725869',
      overview: '范闲归来',
      href: '/play?title=庆余年',
    }),
  );

  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.ok).toBe(true);
  expect(data.item).toEqual(
    expect.objectContaining({
      title: '庆余年 第二季',
      year: '2026',
      rate: '8.9',
      badgeLabel: '独家推荐',
      backdrop: 'https://img.example.com/backdrop.jpg',
      poster: 'https://img.example.com/poster.jpg',
      doubanId: 35725869,
      overview: '范闲归来',
      href: '/play?title=庆余年',
      disabled: false,
    }),
  );
  expect(currentConfig.HeroBannerConfig).toHaveLength(3);
  expect(mockClearConfigCache).toHaveBeenCalledTimes(1);
  expect(mockRevalidatePath).toHaveBeenCalledWith('/');
});

it.each([
  ['空片名', { action: 'add', title: '   ' }],
  [
    '非法跳转协议',
    { action: 'add', title: '片名', href: 'javascript:alert(1)' },
  ],
  [
    '协议相对跳转',
    { action: 'add', title: '片名', href: '//evil.example.com' },
  ],
  [
    '非法横图协议',
    { action: 'add', title: '片名', backdrop: 'javascript:alert(1)' },
  ],
  ['非法豆瓣ID', { action: 'add', title: '片名', doubanId: 'abc' }],
  ['未知操作', { action: 'unknown' }],
])('拒绝非法请求参数（%s）', async (_label, body) => {
  const response = await POST(createJsonRequest(body));
  expect(response.status).toBe(400);
  expect(mockClearConfigCache).not.toHaveBeenCalled();
});

it('支持编辑、启停、排序与删除操作', async () => {
  const updateRes = await POST(
    createJsonRequest({
      action: 'update',
      id: 'banner_1',
      title: '置顶剧一（更新）',
      badgeLabel: '强推',
    }),
  );
  expect(updateRes.status).toBe(200);
  expect(currentConfig.HeroBannerConfig?.[0].title).toBe('置顶剧一（更新）');

  const disableRes = await POST(
    createJsonRequest({ action: 'disable', id: 'banner_1' }),
  );
  expect(disableRes.status).toBe(200);
  expect(currentConfig.HeroBannerConfig?.[0].disabled).toBe(true);

  const enableRes = await POST(
    createJsonRequest({ action: 'enable', id: 'banner_1' }),
  );
  expect(enableRes.status).toBe(200);
  expect(currentConfig.HeroBannerConfig?.[0].disabled).toBe(false);

  const sortRes = await POST(
    createJsonRequest({ action: 'sort', order: ['banner_2', 'banner_1'] }),
  );
  expect(sortRes.status).toBe(200);
  expect(
    (currentConfig.HeroBannerConfig as HeroBannerItem[]).map((b) => b.id),
  ).toEqual(['banner_2', 'banner_1']);

  const deleteRes = await POST(
    createJsonRequest({ action: 'delete', id: 'banner_2' }),
  );
  expect(deleteRes.status).toBe(200);
  expect(
    (currentConfig.HeroBannerConfig as HeroBannerItem[]).map((b) => b.id),
  ).toEqual(['banner_1']);
});

it('目标 ID 不存在时返回 404', async () => {
  const response = await POST(
    createJsonRequest({ action: 'delete', id: 'missing' }),
  );
  expect(response.status).toBe(404);
});
