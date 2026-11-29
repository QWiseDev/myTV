import {
  buildHistoryEntries,
  HISTORY_MIN_PLAY_TIME_SECONDS,
} from './history-entries';
import type { PlayRecord } from './types';

function createRecord(overrides: Partial<PlayRecord> = {}): PlayRecord {
  return {
    title: '测试剧集',
    source_name: '测试源',
    cover: 'https://example.com/poster.webp',
    year: '2026',
    index: 1,
    total_episodes: 26,
    play_time: 73,
    total_time: 2818,
    save_time: 100,
    search_title: '测试剧集',
    ...overrides,
  };
}

describe('buildHistoryEntries', () => {
  it('keeps records played for at least the 15 second history threshold', () => {
    const entries = buildHistoryEntries({
      'src+1': createRecord({ play_time: HISTORY_MIN_PLAY_TIME_SECONDS }),
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe('测试剧集');
  });

  it('filters out click-and-quit records below the 15 second threshold', () => {
    const entries = buildHistoryEntries({
      'src+1': createRecord({ play_time: HISTORY_MIN_PLAY_TIME_SECONDS - 1 }),
    });

    expect(entries).toHaveLength(0);
  });
});
