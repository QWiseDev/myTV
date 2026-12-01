/** @jest-environment node */
import { NextRequest } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { db } from '@/lib/db';

import { GET } from './route';

jest.mock('@/lib/admin-auth', () => ({ requireAdmin: jest.fn() }));
jest.mock('@/lib/db', () => ({
  db: { getUserPlayStatWithRecords: jest.fn() },
}));

it('有用户统计读取失败时整次刷新失败', async () => {
  (requireAdmin as jest.Mock).mockResolvedValue({
    config: { UserConfig: { Users: [{ username: 'demo' }] } },
  });
  jest
    .mocked(db.getUserPlayStatWithRecords)
    .mockRejectedValue(new Error('读取失败'));
  const response = await GET(
    new NextRequest('http://localhost/api/admin/play-stats'),
  );
  expect(response?.status).toBe(500);
});
