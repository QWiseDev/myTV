/**
 * @jest-environment node
 */

import type { PlayRecord } from '@/lib/types';

const mockGetAuthInfoFromCookie = jest.fn();
const mockEnsureUserAccessOrResponse = jest.fn();
const mockClearAllPlayRecords = jest.fn();
const mockDeletePlayRecord = jest.fn();
const mockDeletePlayRecords = jest.fn();
const mockGetPlayRecord = jest.fn();
const mockGetAllPlayRecords = jest.fn();
const mockInvalidateWatchingUpdatesForUser = jest.fn();
const mockSavePlayRecord = jest.fn();
const mockSetCache = jest.fn();

jest.mock('@/lib/auth', () => {
  // jest.mock 工厂内只能用 require：ESM import 不能出现在函数体内
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NextResponse } = require('next/server');

  return {
    getAuthInfoFromCookie: mockGetAuthInfoFromCookie,
    // 与真实 requireUser 行为一致的轻量替身：由 mockGetAuthInfoFromCookie 决定鉴权结果
    requireUser: async (request: unknown) => {
      const authInfo = mockGetAuthInfoFromCookie(request);
      if (!authInfo || !authInfo.username) {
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

jest.mock('@/lib/db', () => ({
  db: {
    clearAllPlayRecords: mockClearAllPlayRecords,
    deletePlayRecord: mockDeletePlayRecord,
    deletePlayRecords: mockDeletePlayRecords,
    getPlayRecord: mockGetPlayRecord,
    getAllPlayRecords: mockGetAllPlayRecords,
    savePlayRecord: mockSavePlayRecord,
    setCache: mockSetCache,
  },
}));

jest.mock('@/lib/user-access', () => ({
  ensureUserAccessOrResponse: mockEnsureUserAccessOrResponse,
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

function createRecord(overrides: Partial<PlayRecord> = {}): PlayRecord {
  return {
    title: '测试影片',
    source_name: '测试源',
    cover: '',
    year: '2025',
    index: 1,
    total_episodes: 10,
    play_time: 100,
    total_time: 1000,
    save_time: 1000,
    search_title: '测试影片',
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function flushAsyncWork() {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe('POST /api/playrecords', () => {
  let DELETE: typeof import('./route').DELETE;
  let GET: typeof import('./route').GET;
  let NextRequest: typeof import('next/server').NextRequest;
  let POST: typeof import('./route').POST;
  let resetUserIpWriteCacheForTests: typeof import('@/lib/user-ip-throttle').resetUserIpWriteCacheForTests;

  beforeAll(async () => {
    global.fetch = edgePrimitives.fetch;
    global.Headers = edgePrimitives.Headers;
    global.Request = edgePrimitives.Request;
    global.Response = edgePrimitives.Response;
    ({ NextRequest } = await import('next/server'));
    ({ DELETE, GET, POST } = await import('./route'));
    ({ resetUserIpWriteCacheForTests } =
      await import('@/lib/user-ip-throttle'));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    resetUserIpWriteCacheForTests();
    mockGetAuthInfoFromCookie.mockReturnValue({ username: 'tester' });
    mockEnsureUserAccessOrResponse.mockResolvedValue({});
    mockClearAllPlayRecords.mockResolvedValue(undefined);
    mockDeletePlayRecord.mockResolvedValue(undefined);
    mockDeletePlayRecords.mockResolvedValue(undefined);
    mockGetPlayRecord.mockResolvedValue(null);
    mockGetAllPlayRecords.mockResolvedValue({});
    mockInvalidateWatchingUpdatesForUser.mockResolvedValue(undefined);
    mockSetCache.mockResolvedValue(undefined);
  });

  function createRequest(record: PlayRecord) {
    return new NextRequest('http://localhost/api/playrecords', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'source-a+id-a', record }),
    });
  }

  function createDeleteRequest(key = 'source-a+id-a') {
    return new NextRequest(
      `http://localhost/api/playrecords?key=${encodeURIComponent(key)}`,
      { method: 'DELETE' },
    );
  }

  test('stamps save_time with server time and drops the client-provided value', async () => {
    const dateSpy = jest.spyOn(Date, 'now').mockReturnValue(2000);
    mockGetAllPlayRecords.mockResolvedValue({});

    const response = await POST(
      createRequest(createRecord({ play_time: 250, save_time: 1000 })),
    );

    expect(response.status).toBe(200);
    expect(mockSavePlayRecord).toHaveBeenCalledWith(
      'tester',
      'source-a',
      'id-a',
      expect.objectContaining({
        play_time: 250,
        save_time: 2000,
      }),
      [],
    );
    dateSpy.mockRestore();
  });

  test('ignores a write blocked by a slightly-newer record within clock-skew tolerance', async () => {
    const dateSpy = jest.spyOn(Date, 'now').mockReturnValue(1000);
    // 跨实例时钟偏差场景：已有记录比本次打点新 1 分钟（在容忍偏差内）
    mockGetAllPlayRecords.mockResolvedValue({
      'source-a+id-a': createRecord({ save_time: 1060 }),
    });

    const response = await POST(createRequest(createRecord()));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      ignored: true,
    });
    expect(mockSavePlayRecord).not.toHaveBeenCalled();
    dateSpy.mockRestore();
  });

  test('saves a record newer than the stored value', async () => {
    const dateSpy = jest.spyOn(Date, 'now').mockReturnValue(2000);
    mockGetAllPlayRecords.mockResolvedValue({
      'source-a+id-a': createRecord({ original_episodes: 10, save_time: 1000 }),
    });

    const response = await POST(
      createRequest(createRecord({ play_time: 250, save_time: 999 })),
    );

    expect(response.status).toBe(200);
    expect(mockSavePlayRecord).toHaveBeenCalledWith(
      'tester',
      'source-a',
      'id-a',
      expect.objectContaining({
        play_time: 250,
        save_time: 2000,
      }),
      [],
    );
    expect(mockInvalidateWatchingUpdatesForUser).not.toHaveBeenCalled();
    dateSpy.mockRestore();
  });

  test('invalidates watching updates when episode progress changes', async () => {
    mockGetAllPlayRecords.mockResolvedValue({
      'source-a+id-a': createRecord({ index: 1 }),
    });

    const response = await POST(
      createRequest(createRecord({ index: 2, save_time: 2000 })),
    );

    expect(response.status).toBe(200);
    expect(mockInvalidateWatchingUpdatesForUser).toHaveBeenCalledWith('tester');
  });

  test('serializes concurrent writes for the same user and record key', async () => {
    const newerSaveGate = createDeferred<void>();
    let serverNow = 1000;
    const dateSpy = jest.spyOn(Date, 'now').mockImplementation(() => serverNow);
    let storedRecord = createRecord({ save_time: 500 });
    mockGetAllPlayRecords.mockImplementation(async () => ({
      'source-a+id-a': storedRecord,
    }));
    mockSavePlayRecord.mockImplementation(
      async (
        _username: string,
        _source: string,
        _id: string,
        record: PlayRecord,
      ) => {
        if (record.save_time === 1000) {
          await newerSaveGate.promise;
        }
        storedRecord = record;
      },
    );

    const newerResponsePromise = POST(
      createRequest(createRecord({ play_time: 250, save_time: 999999 })),
    );
    await flushAsyncWork();
    expect(mockGetAllPlayRecords).toHaveBeenCalledTimes(1);
    expect(mockSavePlayRecord).toHaveBeenCalledTimes(1);

    // 时间推进：旧进度的请求实际更晚到达，服务端按到达顺序打点
    serverNow = 2000;
    const olderResponsePromise = POST(
      createRequest(createRecord({ play_time: 50, save_time: 1000 })),
    );
    await flushAsyncWork();

    // 较晚到达的请求必须等较新请求完成保存后，才能重新读取。
    expect(mockGetAllPlayRecords).toHaveBeenCalledTimes(1);

    newerSaveGate.resolve();
    const [newerResponse, olderResponse] = await Promise.all([
      newerResponsePromise,
      olderResponsePromise,
    ]);

    expect(newerResponse.status).toBe(200);
    expect(olderResponse.status).toBe(200);
    // 服务端打点后按到达顺序写入：晚到请求覆盖为最新到达值
    await expect(olderResponse.json()).resolves.toEqual({
      success: true,
    });
    expect(mockGetAllPlayRecords).toHaveBeenCalledTimes(2);
    expect(mockSavePlayRecord).toHaveBeenCalledTimes(2);
    expect(storedRecord.play_time).toBe(50);
    expect(storedRecord.save_time).toBe(2000);
    dateSpy.mockRestore();
  });

  test('orders delete after an in-flight save', async () => {
    const saveGate = createDeferred<void>();
    let storedRecord: PlayRecord | null = createRecord({ save_time: 500 });
    mockGetAllPlayRecords.mockImplementation(async () => ({
      'source-a+id-a': storedRecord,
    }));
    mockSavePlayRecord.mockImplementation(
      async (
        _username: string,
        _source: string,
        _id: string,
        record: PlayRecord,
      ) => {
        await saveGate.promise;
        storedRecord = record;
      },
    );
    mockDeletePlayRecord.mockImplementation(async () => {
      storedRecord = null;
    });

    const saveResponsePromise = POST(
      createRequest(
        createRecord({ play_time: 250, save_time: Date.now() + 1000 }),
      ),
    );
    await flushAsyncWork();
    expect(mockSavePlayRecord).toHaveBeenCalledTimes(1);

    const deleteResponsePromise = DELETE(createDeleteRequest());
    await flushAsyncWork();
    expect(mockDeletePlayRecord).not.toHaveBeenCalled();

    saveGate.resolve();
    const [saveResponse, deleteResponse] = await Promise.all([
      saveResponsePromise,
      deleteResponsePromise,
    ]);
    expect(saveResponse.status).toBe(200);
    expect(deleteResponse.status).toBe(200);
    expect(mockDeletePlayRecord).toHaveBeenCalledTimes(1);
    expect(mockInvalidateWatchingUpdatesForUser).toHaveBeenCalledWith('tester');
    expect(storedRecord).toBeNull();
  });

  test('invalidates watching updates after clearing all records', async () => {
    const response = await DELETE(
      new NextRequest('http://localhost/api/playrecords', {
        method: 'DELETE',
      }),
    );

    expect(response.status).toBe(200);
    expect(mockClearAllPlayRecords).toHaveBeenCalledWith('tester');
    expect(mockInvalidateWatchingUpdatesForUser).toHaveBeenCalledWith('tester');
  });

  test('supports O(1) single-key GET ?key=...', async () => {
    const record = createRecord({ play_time: 320 });
    mockGetPlayRecord.mockResolvedValueOnce(record);

    const response = await GET(
      new NextRequest('http://localhost/api/playrecords?key=source-a%2Bid-a', {
        method: 'GET',
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ record });
    expect(mockGetPlayRecord).toHaveBeenCalledWith(
      'tester',
      'source-a',
      'id-a',
    );
    expect(mockGetAllPlayRecords).not.toHaveBeenCalled();
  });

  test('throttles user_ip cache writes for repeated heartbeats from same IP', async () => {
    const req1 = new NextRequest('http://localhost/api/playrecords', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '1.2.3.4',
      },
      body: JSON.stringify({
        key: 'source-a+id-a',
        record: createRecord({ play_time: 30 }),
      }),
    });
    const req2 = new NextRequest('http://localhost/api/playrecords', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '1.2.3.4',
      },
      body: JSON.stringify({
        key: 'source-a+id-a',
        record: createRecord({ play_time: 60 }),
      }),
    });

    await POST(req1);
    await POST(req2);

    expect(mockSetCache).toHaveBeenCalledTimes(1);
    expect(mockSetCache).toHaveBeenCalledWith(
      'user_ip:tester',
      '1.2.3.4',
      24 * 60 * 60,
    );
  });

  test('supports batch DELETE with JSON keys array', async () => {
    const response = await DELETE(
      new NextRequest('http://localhost/api/playrecords', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keys: ['source-a+id-a', 'source-b+id-b', 'source-a+id-a'],
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(mockDeletePlayRecords).toHaveBeenCalledWith('tester', [
      'source-a+id-a',
      'source-b+id-b',
    ]);
    expect(mockClearAllPlayRecords).not.toHaveBeenCalled();
    expect(mockInvalidateWatchingUpdatesForUser).toHaveBeenCalledWith('tester');
  });
});

export {};
