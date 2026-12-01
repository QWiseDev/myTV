/** @jest-environment node */
import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { db } from '@/lib/db';

import { GET } from './route';

jest.mock('@/lib/admin-auth', () => ({ requireAdmin: jest.fn() }));
jest.mock('@/lib/db', () => ({
  db: {
    getAllUsers: jest.fn(),
    getAllPlayRecords: jest.fn(),
    getCacheHash: jest.fn(),
  },
}));

it('并发刷新独立鉴权、共享一次扫描，每批最多读取 8 个用户，失败后可重试', async () => {
  const req = new NextRequest('http://localhost/api/admin/watching');
  const users = Array.from({ length: 19 }, (_, i) => String(i));
  (requireAdmin as jest.Mock).mockResolvedValue({
    config: { UserConfig: { Users: [] } },
  });
  jest.mocked(db.getAllUsers).mockResolvedValue(users);
  jest.mocked(db.getCacheHash).mockResolvedValue({});
  let active = 0,
    peak = 0;
  jest.mocked(db.getAllPlayRecords).mockImplementation(async () => {
    peak = Math.max(++active, peak);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return {};
  });
  const first = GET(req);
  const second = GET(req);
  (requireAdmin as jest.Mock).mockResolvedValueOnce({
    response: new NextResponse(null, { status: 403 }),
  });
  const responses = await Promise.all([first, second, GET(req)]);
  expect(responses.map((response) => response?.status)).toEqual([
    200, 200, 403,
  ]);
  expect(await responses[0]!.json()).toEqual(await responses[1]!.json());
  expect(requireAdmin).toHaveBeenCalledTimes(3);
  expect(db.getAllUsers).toHaveBeenCalledTimes(1);
  expect(db.getAllPlayRecords).toHaveBeenCalledTimes(users.length);
  expect(peak).toBeLessThanOrEqual(8);
  jest.mocked(db.getAllUsers).mockRejectedValueOnce(new Error('读取失败'));
  expect((await GET(req))?.status).toBe(500);
  expect((await GET(req))?.status).toBe(200);
});
