import { buildContinueWatchingDisplayState } from './continue-watching-display';
import { buildHistoryEntries } from './history-entries';
import {
  formatLiveWatchDuration,
  isLivePlayRecord,
  LIVE_PLAY_RECORD_MIN_SECONDS,
} from './live-play-record';
import { findCrossKeySameShowRecords } from './play-record-merge';
import type { PlayRecord } from './types';
import { buildUserMenuContinueWatchingRecords } from './user-menu-continue-watching';

function makeLiveRecord(overrides: Partial<PlayRecord> = {}): PlayRecord {
  return {
    title: 'CCTV-1 综合',
    source_name: '默认直播源',
    cover:
      '/api/proxy/logo?url=https%3A%2F%2Fexample.com%2Fcctv1.png&source=cn',
    year: '',
    index: 1,
    total_episodes: 1,
    play_time: 240,
    total_time: 0,
    save_time: Date.now(),
    search_title: 'CCTV-1 综合',
    remarks: '直播TV',
    origin: 'live',
    ...overrides,
  };
}

describe('live-play-record 直播播放记录与 3 分钟门槛', () => {
  it('识别直播记录与格式化观看时长', () => {
    expect(isLivePlayRecord({ origin: 'live' })).toBe(true);
    expect(isLivePlayRecord({ origin: undefined }, 'live_cn')).toBe(true);
    expect(isLivePlayRecord({ origin: 'vod' }, 'iqiyi')).toBe(false);

    expect(formatLiveWatchDuration(30)).toBe('不足 1 分钟');
    expect(formatLiveWatchDuration(180)).toBe('3 分钟');
    expect(formatLiveWatchDuration(3600)).toBe('1 小时');
    expect(formatLiveWatchDuration(4500)).toBe('1 小时 15 分');
  });

  it('播放不足 3 分钟的直播记录不进入观看历史与继续观看', () => {
    const records: Record<string, PlayRecord> = {
      'live_cn+live_ch1': makeLiveRecord({
        play_time: LIVE_PLAY_RECORD_MIN_SECONDS - 1,
      }),
      'live_cn+live_ch2': makeLiveRecord({
        title: 'CCTV-5 体育',
        play_time: LIVE_PLAY_RECORD_MIN_SECONDS,
      }),
    };

    const history = buildHistoryEntries(records);
    expect(history).toHaveLength(1);
    expect(history[0].title).toBe('CCTV-5 体育');
    expect(history[0].isLive).toBe(true);
    expect(history[0].href).toBe('/live?source=cn&id=ch2');
    expect(history[0].watchLabel).toBe('已观看 3 分钟');

    const continueWatching = buildContinueWatchingDisplayState(records);
    expect(continueWatching.displayItems).toHaveLength(1);
    expect(continueWatching.displayItems[0].isLive).toBe(true);
    expect(continueWatching.displayItems[0].isUnfinished).toBe(true);
    expect(continueWatching.displayItems[0].playHref).toBe(
      '/live?source=cn&id=ch2',
    );
    expect(continueWatching.displayItems[0].progressText).toBe('已观看 3 分钟');

    const userMenuRecords = buildUserMenuContinueWatchingRecords(records, {
      enableProgressFilter: true,
      minProgress: 1,
      maxProgress: 95,
    });
    expect(userMenuRecords.map((r) => r.key)).toEqual(['live_cn+live_ch2']);
  });

  it('重排后旧序号链接携带名称，合并仅替换同源同名的旧序号', () => {
    const record = makeLiveRecord();
    const records = {
      'live_cn+live_cn-0': record,
      'live_cn+live_cn-1': makeLiveRecord({ title: '另一个台' }),
      'live_cn+live_cn-ch-other': record,
      'live_other+live_other-1': record,
    };
    const [entry] = buildHistoryEntries({ 'live_cn+live_cn-0': record });
    expect(
      new URL(entry.href, 'https://example.com').searchParams.get(
        'channelName',
      ),
    ).toBe(record.title);
    expect(
      findCrossKeySameShowRecords(
        record,
        'live_cn+live_cn-ch-new',
        records,
      ).map((item) => item.key),
    ).toEqual(['live_cn+live_cn-0']);
  });

  it('直播频道与同名点播影视不跨类型合并', () => {
    const liveRecord = makeLiveRecord({ title: '新闻联播' });
    const vodRecord: PlayRecord = {
      title: '新闻联播',
      source_name: '某影视站',
      cover: 'https://example.com/poster.jpg',
      year: '',
      index: 1,
      total_episodes: 1,
      play_time: 600,
      total_time: 1800,
      save_time: Date.now() - 1000,
      search_title: '新闻联播',
    };

    const candidates = findCrossKeySameShowRecords(
      liveRecord,
      'live_cn+live_news',
      { 'vod_site+123': vodRecord },
    );
    expect(candidates).toEqual([]);
  });
});
