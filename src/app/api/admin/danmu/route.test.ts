/** @jest-environment node */

import type { NextRequest } from 'next/server';

const mockRequireAdmin = jest.fn();
const mockMutateAdminConfig = jest.fn();
const mockClearConfigCache = jest.fn();

jest.mock('@/lib/admin-auth', () => ({
  requireAdmin: mockRequireAdmin,
}));

jest.mock('@/lib/config', () => ({
  clearConfigCache: mockClearConfigCache,
  mutateAdminConfig: mockMutateAdminConfig,
}));

let POST: typeof import('./route').POST;
let currentConfig: { DanmuConfig: { apiBaseUrl: string } };

function createJsonRequest(body: unknown): NextRequest {
  return new Request('http://localhost/api/admin/danmu', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeAll(async () => {
  ({ POST } = await import('./route'));
});

beforeEach(() => {
  currentConfig = { DanmuConfig: { apiBaseUrl: '' } };
  mockRequireAdmin.mockReset().mockResolvedValue({
    username: 'admin',
    config: currentConfig,
  });
  mockMutateAdminConfig
    .mockReset()
    .mockImplementation(
      async (mutator: (cfg: typeof currentConfig) => void) => {
        await mutator(currentConfig);
        return currentConfig;
      },
    );
  mockClearConfigCache.mockReset();
});

it.each([
  ['内嵌凭证', 'https://user:pass@danmu.example'],
  ['携带查询参数', 'https://danmu.example?token=secret'],
  ['携带锚点', 'https://danmu.example#hash'],
])('拒绝不安全或格式受限的弹幕 API 地址 (%s)', async (_label, apiBaseUrl) => {
  const response = await POST(createJsonRequest({ apiBaseUrl }));
  expect(response?.status).toBe(400);
  expect(mockMutateAdminConfig).not.toHaveBeenCalled();
  expect(mockClearConfigCache).not.toHaveBeenCalled();
});

it.each([
  ['回环 IP', 'http://127.0.0.1:9321'],
  ['本机域名', 'http://localhost:9321'],
  ['内网地址', 'http://192.168.1.10:9321'],
  ['docker 服务名', 'http://danmu-api:9321/klm'],
])('允许管理端配置指向内网/回环的弹幕服务 (%s)', async (_label, apiBaseUrl) => {
  const response = await POST(createJsonRequest({ apiBaseUrl }));
  expect(response?.status).toBe(200);
  expect(mockMutateAdminConfig).toHaveBeenCalledTimes(1);
  expect(currentConfig).toEqual({
    DanmuConfig: { apiBaseUrl },
  });
  expect(mockClearConfigCache).toHaveBeenCalledTimes(1);
});

it('拒绝非字符串的 apiBaseUrl', async () => {
  const response = await POST(createJsonRequest({ apiBaseUrl: 12345 }));
  expect(response?.status).toBe(400);
  expect(mockMutateAdminConfig).not.toHaveBeenCalled();
});

it('保存合法的公开地址并规范化尾部斜杠，支持清空配置', async () => {
  const saveResponse = await POST(
    createJsonRequest({ apiBaseUrl: '  https://danmu.example///  ' }),
  );
  expect(saveResponse?.status).toBe(200);
  expect(currentConfig).toEqual({
    DanmuConfig: { apiBaseUrl: 'https://danmu.example' },
  });
  expect(mockClearConfigCache).toHaveBeenCalledTimes(1);

  const clearResponse = await POST(createJsonRequest({ apiBaseUrl: '   ' }));
  expect(clearResponse?.status).toBe(200);
  expect(currentConfig).toEqual({
    DanmuConfig: { apiBaseUrl: '' },
  });
  expect(mockClearConfigCache).toHaveBeenCalledTimes(2);
});
