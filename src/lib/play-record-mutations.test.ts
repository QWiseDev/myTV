import { generateStorageKey } from './storage-key';
import type { PlayRecord } from './types';

const mockDeleteCache = jest.fn();
const mockGetPlayRecord = jest.fn();
const mockSavePlayRecord = jest.fn();
const mockGetAllPlayRecords = jest.fn();
const mockDeletePlayRecord = jest.fn();

jest.mock('./db', () => ({
  db: {
    getPlayRecord: mockGetPlayRecord,
    savePlayRecord: mockSavePlayRecord,
    getAllPlayRecords: mockGetAllPlayRecords,
    deletePlayRecord: mockDeletePlayRecord,
  },
}));

jest.mock('./watching-updates-cache', () => ({
  invalidateWatchingUpdatesForUser: mockDeleteCache,
}));

let savePlayRecordMutation: typeof import('./play-record-mutations').savePlayRecordMutation;
let serializePlayRecordMutation: typeof import('./play-record-mutations').serializePlayRecordMutation;

function createRecord(overrides: Partial<PlayRecord> = {}): PlayRecord {
  return {
    cover: '',
    index: 1,
    original_episodes: 12,
    play_time: 10,
    save_time: 100,
    search_title: '测试剧集',
    source_name: '测试源',
    title: '测试剧集',
    total_episodes: 12,
    total_time: 100,
    year: '2026',
    ...overrides,
  };
}

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('play record mutations', () => {
  // save_time 由服务端打点：固定 Date.now 以断言入库时间戳
  const SERVER_NOW = 1000;
  const FUTURE_GARBAGE_SAVE_TIME = SERVER_NOW + 2 * 24 * 60 * 60 * 1000;

  beforeAll(async () => {
    ({ savePlayRecordMutation, serializePlayRecordMutation } =
      await import('./play-record-mutations'));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(SERVER_NOW);
    mockDeleteCache.mockResolvedValue(undefined);
    mockGetPlayRecord.mockResolvedValue(null);
    mockSavePlayRecord.mockResolvedValue(undefined);
    mockGetAllPlayRecords.mockResolvedValue({});
    mockDeletePlayRecord.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does not recreate a record deleted before a cron refresh acquires the queue', async () => {
    const deleteGate = createDeferred();
    let storedRecord: PlayRecord | null = createRecord();
    mockGetPlayRecord.mockImplementation(async () => storedRecord);
    const deletePromise = serializePlayRecordMutation(
      'delete-race-user',
      async () => {
        await deleteGate.promise;
        storedRecord = null;
      },
    );
    const cronSavePromise = savePlayRecordMutation(
      'delete-race-user',
      'source',
      'id',
      createRecord({ total_episodes: 13 }),
      { expectedSaveTime: 100, requireExisting: true },
    );

    deleteGate.resolve();
    await Promise.all([deletePromise, cronSavePromise]);

    expect(mockSavePlayRecord).not.toHaveBeenCalled();
  });

  it('does not overwrite a record changed after cron captured its detail input', async () => {
    mockGetPlayRecord.mockResolvedValue(createRecord({ save_time: 200 }));

    const result = await savePlayRecordMutation(
      'update-race-user',
      'source',
      'id',
      createRecord({ save_time: 100, total_episodes: 13 }),
      { expectedSaveTime: 100, requireExisting: true },
    );

    expect(result).toEqual({ ignored: true });
    expect(mockSavePlayRecord).not.toHaveBeenCalled();
  });

  it('stamps save_time with server time and drops the client-provided value', async () => {
    mockGetAllPlayRecords.mockResolvedValue({});

    await savePlayRecordMutation(
      'server-time-user',
      'bfzy',
      'id-new',
      createRecord({ save_time: 999999 }),
    );

    expect(mockSavePlayRecord).toHaveBeenCalledTimes(1);
    const stored = mockSavePlayRecord.mock.calls[0][3] as PlayRecord;
    expect(stored.save_time).toBe(SERVER_NOW);
  });

  it('ignores the incoming save when the same-key record was saved later', async () => {
    mockGetAllPlayRecords.mockResolvedValue({
      [generateStorageKey('bfzy', 'id-new')]: createRecord({
        save_time: SERVER_NOW + 100,
      }),
    });

    const result = await savePlayRecordMutation(
      'stale-user',
      'bfzy',
      'id-new',
      createRecord(),
    );

    expect(result).toEqual({ ignored: true });
    expect(mockSavePlayRecord).not.toHaveBeenCalled();
  });

  it('uses O(1) fast path without full scan when existing record identity is unchanged', async () => {
    mockGetPlayRecord.mockResolvedValue(
      createRecord({ save_time: 500, play_time: 100 }),
    );

    const result = await savePlayRecordMutation(
      'fast-heartbeat-user',
      'bfzy',
      'id-existing',
      createRecord({ play_time: 130 }),
    );

    expect(result).toEqual({ ignored: false });
    expect(mockGetPlayRecord).toHaveBeenCalledWith(
      'fast-heartbeat-user',
      'bfzy',
      'id-existing',
    );
    expect(mockGetAllPlayRecords).not.toHaveBeenCalled();
    expect(mockSavePlayRecord).toHaveBeenCalledWith(
      'fast-heartbeat-user',
      'bfzy',
      'id-existing',
      expect.objectContaining({ play_time: 130, save_time: SERVER_NOW }),
      [],
    );
  });

  it('overwrites a future-stamped garbage record instead of being blocked by it', async () => {
    mockGetAllPlayRecords.mockResolvedValue({
      [generateStorageKey('bfzy', 'id-new')]: createRecord({
        save_time: FUTURE_GARBAGE_SAVE_TIME,
      }),
    });

    const result = await savePlayRecordMutation(
      'garbage-user',
      'bfzy',
      'id-new',
      createRecord(),
    );

    expect(result).toEqual({ ignored: false });
    expect(mockSavePlayRecord).toHaveBeenCalledTimes(1);
    const stored = mockSavePlayRecord.mock.calls[0][3] as PlayRecord;
    expect(stored.save_time).toBe(SERVER_NOW);
  });

  describe('cross-source same-title merge', () => {
    const otherKey = generateStorageKey('dyttky', 'id-old');

    it('deletes older same-title records from other sources and keeps the incoming one', async () => {
      mockGetPlayRecord.mockResolvedValue(null);
      mockGetAllPlayRecords.mockResolvedValue({
        [otherKey]: createRecord({ save_time: 50, source_name: '另一源' }),
      });

      const result = await savePlayRecordMutation(
        'merge-user',
        'bfzy',
        'id-new',
        createRecord({ save_time: 100 }),
      );

      expect(result).toEqual({ ignored: false });
      expect(mockDeletePlayRecord).not.toHaveBeenCalled();
      expect(mockSavePlayRecord.mock.calls[0][4]).toEqual([otherKey]);
      expect(mockSavePlayRecord).toHaveBeenCalledTimes(1);
      // 合并删除了旧源记录，追更缓存需要失效
      expect(mockDeleteCache).toHaveBeenCalledWith('merge-user');
    });

    it('ignores the incoming save when a newer same-title record exists', async () => {
      mockGetPlayRecord.mockResolvedValue(null);
      mockGetAllPlayRecords.mockResolvedValue({
        [otherKey]: createRecord({ save_time: SERVER_NOW + 100 }),
      });

      const result = await savePlayRecordMutation(
        'merge-stale-user',
        'bfzy',
        'id-new',
        createRecord({ save_time: 100 }),
      );

      expect(result).toEqual({ ignored: true });
      expect(mockDeletePlayRecord).not.toHaveBeenCalled();
      expect(mockSavePlayRecord).not.toHaveBeenCalled();
    });

    it('merges over a future-stamped garbage same-title record', async () => {
      mockGetPlayRecord.mockResolvedValue(null);
      mockGetAllPlayRecords.mockResolvedValue({
        [otherKey]: createRecord({
          save_time: FUTURE_GARBAGE_SAVE_TIME,
          source_name: '另一源',
        }),
      });

      const result = await savePlayRecordMutation(
        'merge-garbage-user',
        'bfzy',
        'id-new',
        createRecord(),
      );

      expect(result).toEqual({ ignored: false });
      expect(mockDeletePlayRecord).not.toHaveBeenCalled();
      expect(mockSavePlayRecord.mock.calls[0][4]).toEqual([otherKey]);
      expect(mockSavePlayRecord).toHaveBeenCalledTimes(1);
    });

    it('keeps records of a different year even when titles match', async () => {
      mockGetPlayRecord.mockResolvedValue(null);
      mockGetAllPlayRecords.mockResolvedValue({
        [otherKey]: createRecord({ year: '2010', save_time: 50 }),
      });

      const result = await savePlayRecordMutation(
        'merge-year-user',
        'bfzy',
        'id-new',
        createRecord({ save_time: 100 }),
      );

      expect(result).toEqual({ ignored: false });
      expect(mockDeletePlayRecord).not.toHaveBeenCalled();
      expect(mockSavePlayRecord).toHaveBeenCalledTimes(1);
    });
  });
});
