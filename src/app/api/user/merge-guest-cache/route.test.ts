/**
 * @jest-environment node
 */

import type { PlayRecord } from '@/lib/types';

const mockGetAuthInfoFromCookie = jest.fn();
const mockEnsureUserAccessOrResponse = jest.fn();
const mockGetAllPlayRecords = jest.fn();
const mockSavePlayRecord = jest.fn();
const mockDeletePlayRecord = jest.fn();
const mockAddSearchHistory = jest.fn();
const mockGetSearchHistory = jest.fn();
const mockInvalidateWatchingUpdatesForUser = jest.fn();

jest.mock('@/lib/auth', () => {
  // jest.mock 工厂内只能用 require：ESM import 不能出现在函数体内
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NextResponse } = require('next/server');
  return {
    requireUser: async (request: unknown) => {
      const authInfo = mockGetAuthInfoFromCookie(request);
      if (!authInfo?.username) {
        return {
          response: NextResponse.json(
            { error: 'Unauthorized' },
            { status: 401 },
          ),
        };
      }
      return { authInfo };
    },
  };
});

jest.mock('@/lib/user-access', () => ({
  ensureUserAccessOrResponse: mockEnsureUserAccessOrResponse,
}));

jest.mock('@/lib/db', () => ({
  db: {
    getAllPlayRecords: mockGetAllPlayRecords,
    savePlayRecord: mockSavePlayRecord,
    deletePlayRecord: mockDeletePlayRecord,
    addSearchHistory: mockAddSearchHistory,
    getSearchHistory: mockGetSearchHistory,
  },
}));

jest.mock('@/lib/watching-updates-cache', () => ({
  invalidateWatchingUpdatesForUser: mockInvalidateWatchingUpdatesForUser,
}));

const edgePrimitives = jest.requireActual(
  'next/dist/compiled/@edge-runtime/primitives',
) as {
  fetch: typeof fetch;
  Headers: typeof Headers;
  Request: typeof Request;
  Response: typeof Response;
};

function makeRecord(overrides: Partial<PlayRecord> = {}): PlayRecord {
  return {
    title: '影片A',
    source_name: '源A',
    cover: 'https://img/a.jpg',
    year: '2026',
    index: 1,
    total_episodes: 10,
    play_time: 100,
    total_time: 1000,
    save_time: 1000,
    search_title: '影片A',
    ...overrides,
  };
}

describe('POST /api/user/merge-guest-cache', () => {
  let POST: typeof import('./route').POST;
  let NextRequest: typeof import('next/server').NextRequest;

  beforeAll(async () => {
    global.fetch = edgePrimitives.fetch;
    global.Headers = edgePrimitives.Headers;
    global.Request = edgePrimitives.Request;
    global.Response = edgePrimitives.Response;
    ({ NextRequest } = await import('next/server'));
    ({ POST } = await import('./route'));
  });

  beforeEach(() => {
    mockGetAuthInfoFromCookie
      .mockReset()
      .mockReturnValue({ username: 'alice', timestamp: Date.now() });
    mockEnsureUserAccessOrResponse
      .mockReset()
      .mockResolvedValue({ allowed: true });
    mockGetAllPlayRecords.mockReset().mockResolvedValue({});
    mockSavePlayRecord.mockReset().mockResolvedValue(undefined);
    mockDeletePlayRecord.mockReset().mockResolvedValue(undefined);
    mockAddSearchHistory.mockReset().mockResolvedValue(undefined);
    mockGetSearchHistory.mockReset().mockResolvedValue([]);
    mockInvalidateWatchingUpdatesForUser
      .mockReset()
      .mockResolvedValue(undefined);
  });

  it('未登录返回 401', async () => {
    mockGetAuthInfoFromCookie.mockReturnValue(null);
    const req = new NextRequest(
      'http://localhost:3000/api/user/merge-guest-cache',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ searchHistory: ['杀手'] }),
      },
    );
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('播放记录合并：钳制未来时间戳、跳过云端更新记录、执行跨源同名合并，并按逆序合并搜索历史', async () => {
    const now = Date.now();
    mockGetAllPlayRecords.mockResolvedValue({
      'src1+cloudNewer': makeRecord({
        title: '云端更新剧',
        index: 5,
        save_time: now - 1000,
      }),
      'srcOld+sameShow': makeRecord({
        title: '跨源同剧',
        source_name: '旧源',
        index: 2,
        save_time: now - 10_000,
      }),
    });
    mockGetSearchHistory.mockResolvedValue(['杀手', '三体', '云端词']);

    const req = new NextRequest(
      'http://localhost:3000/api/user/merge-guest-cache',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          playRecords: {
            'src1+cloudNewer': makeRecord({
              title: '云端更新剧',
              index: 2,
              save_time: now - 5000,
            }),
            'srcNew+sameShow': makeRecord({
              title: '跨源同剧',
              source_name: '新源',
              index: 4,
              // 故意传未来时间戳，验证服务端强制钳制到 <= now
              save_time: now + 999_999_999,
            }),
          },
          searchHistory: ['杀手', '三体'],
        }),
      },
    );

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.playRecords.merged).toBe(1);
    expect(data.playRecords.skipped).toBe(1);
    // 旧源被删除，新源时间戳被钳制不大于服务端时间
    expect(mockDeletePlayRecord).toHaveBeenCalledWith(
      'alice',
      'srcOld',
      'sameShow',
    );
    const savedRecord = mockSavePlayRecord.mock.calls[0][3] as PlayRecord;
    expect(savedRecord.save_time).toBeLessThanOrEqual(Date.now());
    expect(data.playRecords.records['srcOld+sameShow']).toBeUndefined();
    expect(data.playRecords.records['srcNew+sameShow']).toBeDefined();

    // 搜索历史按逆序入队，保证「杀手」排在「三体」之前
    expect(mockAddSearchHistory.mock.calls).toEqual([
      ['alice', '三体'],
      ['alice', '杀手'],
    ]);
    expect(data.searchHistory.history).toEqual(['杀手', '三体', '云端词']);
    expect(mockInvalidateWatchingUpdatesForUser).toHaveBeenCalledTimes(1);
  });
});
