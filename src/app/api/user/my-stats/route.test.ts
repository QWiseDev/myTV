/** @jest-environment node */
import { NextRequest } from 'next/server';

import { db } from '@/lib/db';

import { DELETE, POST, PUT } from './route';

jest.mock('@/lib/auth', () => ({
  requireUser: async () => ({ authInfo: { username: 'demo', timestamp: 1 } }),
}));
jest.mock('@/lib/user-access', () => ({
  ensureUserAccessOrResponse: async () => ({ resolved: { user: {} } }),
}));
jest.mock('@/lib/db', () => ({
  db: { getUserPlayStat: jest.fn(), updateUserLoginStats: jest.fn() },
}));
const request = (method: string, body?: object) =>
  new NextRequest('http://localhost/api/user/my-stats', {
    method,
    body: JSON.stringify(body),
  });

it('登录统计写入失败返回服务错误', async () => {
  jest
    .mocked(db.getUserPlayStat)
    .mockResolvedValue({ loginCount: 1 } as Awaited<
      ReturnType<typeof db.getUserPlayStat>
    >);
  jest.mocked(db.updateUserLoginStats).mockRejectedValue(new Error('保存失败'));
  expect((await PUT(request('PUT', { loginTime: Date.now() }))).status).toBe(
    500,
  );
});
it('独立写入或清零派生统计返回 405', async () => {
  expect(
    (
      await POST(
        request('POST', { watchTime: 1, movieKey: 'demo', timestamp: 1 }),
      )
    ).status,
  ).toBe(405);
  expect((await DELETE(request('DELETE'))).status).toBe(405);
});
