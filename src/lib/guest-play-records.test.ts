import {
  clearGuestPlayRecords,
  deleteGuestPlayRecord,
  getOrCreateGuestVisitorId,
  GUEST_PLAY_RECORDS_STORAGE_KEY,
  MAX_GUEST_PLAY_RECORDS,
  readGuestPlayRecords,
  resetGuestPlayRecordsMemoryFallbackForTest,
  saveGuestPlayRecord,
} from './guest-play-records';
import type { PlayRecord } from './types';

function makeRecord(overrides: Partial<PlayRecord> = {}): PlayRecord {
  return {
    title: '测试剧集',
    source_name: '爱奇艺',
    cover: 'https://img/cover.jpg',
    year: '2026',
    index: 1,
    total_episodes: 20,
    play_time: 120,
    total_time: 1800,
    save_time: 1000,
    search_title: '测试剧集',
    ...overrides,
  };
}

describe('guest-play-records 本地缓存', () => {
  beforeEach(() => {
    localStorage.clear();
    resetGuestPlayRecordsMemoryFallbackForTest();
  });

  afterEach(() => {
    localStorage.clear();
    resetGuestPlayRecordsMemoryFallbackForTest();
  });

  it('保存时自动补齐 save_time 并支持跨源同名合并与防旧时间回写', () => {
    saveGuestPlayRecord('mtzy.me', 'id1', makeRecord({ save_time: 2000 }));
    // 同作品换源且时间更新 -> 自动移除旧源
    saveGuestPlayRecord(
      'bfzy.tv',
      'id2',
      makeRecord({ source_name: '暴风', index: 3, save_time: 3000 }),
    );

    let records = readGuestPlayRecords();
    expect(Object.keys(records)).toEqual(['bfzy.tv+id2']);
    expect(records['bfzy.tv+id2'].index).toBe(3);

    // 旧时间回写被忽略
    saveGuestPlayRecord(
      'mtzy.me',
      'id1',
      makeRecord({ index: 1, save_time: 1500 }),
    );
    records = readGuestPlayRecords();
    expect(Object.keys(records)).toEqual(['bfzy.tv+id2']);
  });

  it('超出容量上限时按 save_time 淘汰最旧记录', () => {
    for (let i = 1; i <= MAX_GUEST_PLAY_RECORDS + 5; i += 1) {
      saveGuestPlayRecord(
        'mtzy.me',
        `id${i}`,
        makeRecord({ title: `影片${i}`, save_time: i * 1000 }),
      );
    }

    const records = readGuestPlayRecords();
    expect(Object.keys(records)).toHaveLength(MAX_GUEST_PLAY_RECORDS);
    expect(records['mtzy.me+id1']).toBeUndefined();
    expect(records[`mtzy.me+id${MAX_GUEST_PLAY_RECORDS + 5}`]).toBeDefined();
  });

  it('损坏 JSON 兜底返回空对象，且支持删除/清空与生成稳定 visitorId', () => {
    localStorage.setItem(GUEST_PLAY_RECORDS_STORAGE_KEY, '{broken json');
    expect(readGuestPlayRecords()).toEqual({});

    saveGuestPlayRecord('mtzy.me', 'a', makeRecord({ title: 'A' }));
    deleteGuestPlayRecord('mtzy.me', 'a');
    expect(readGuestPlayRecords()).toEqual({});

    saveGuestPlayRecord('mtzy.me', 'b', makeRecord({ title: 'B' }));
    clearGuestPlayRecords();
    expect(readGuestPlayRecords()).toEqual({});

    const vid1 = getOrCreateGuestVisitorId();
    const vid2 = getOrCreateGuestVisitorId();
    expect(vid1).toMatch(/^[A-Za-z0-9_-]{8,32}$/);
    expect(vid2).toBe(vid1);
  });
});
