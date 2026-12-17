import { act, renderHook } from '@testing-library/react';
import { type MutableRefObject } from 'react';

import { getPlayRecordByKey, savePlayRecord } from '@/lib/db.client';
import { LIVE_PLAY_RECORD_MIN_SECONDS } from '@/lib/live-play-record';

import { useLivePlayProgress } from './useLivePlayProgress';
import type { LiveChannel, LiveSource } from './useLiveSources';

jest.mock('@/lib/auth', () => ({
  getAuthInfoFromBrowserCookie: jest.fn(() => ({ username: 'tester' })),
}));

jest.mock('@/lib/db.client', () => ({
  generateStorageKey: (source: string, id: string) => `${source}+${id}`,
  getPlayRecordByKey: jest.fn(),
  savePlayRecord: jest.fn().mockResolvedValue(undefined),
}));

const sampleSource: LiveSource = {
  key: 'cn',
  name: '国内直播',
  url: 'https://example.com/cn.m3u',
  from: 'config',
};

const sampleChannel: LiveChannel = {
  id: 'cctv1',
  tvgId: 'CCTV1',
  name: 'CCTV-1 综合',
  logo: 'https://example.com/cctv1.png',
  group: '央视',
  url: 'https://example.com/cctv1.m3u8',
};

describe('useLivePlayProgress', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    (getPlayRecordByKey as jest.Mock).mockResolvedValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('播放未满 3 分钟不保存记录，满 3 分钟后写入 origin=live 记录', async () => {
    const video = {
      paused: false,
      ended: false,
      readyState: 4,
    } as unknown as HTMLVideoElement;
    const artPlayerRef = {
      current: { video },
    } as MutableRefObject<{ video?: HTMLVideoElement } | null>;

    renderHook(() =>
      useLivePlayProgress({
        artPlayerRef,
        currentSource: sampleSource,
        currentChannel: sampleChannel,
      }),
    );

    await act(async () => {
      jest.advanceTimersByTime((LIVE_PLAY_RECORD_MIN_SECONDS - 1) * 1000);
    });
    expect(savePlayRecord).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(savePlayRecord).toHaveBeenCalledTimes(1);
    expect(savePlayRecord).toHaveBeenCalledWith(
      'live_cn',
      'live_cctv1',
      expect.objectContaining({
        title: 'CCTV-1 综合',
        source_name: '国内直播',
        origin: 'live',
        remarks: '直播TV',
        play_time: LIVE_PLAY_RECORD_MIN_SECONDS,
        total_time: 0,
      }),
    );
  });

  it('播放器暂停时不累计时长，且累加历史已看时长', async () => {
    (getPlayRecordByKey as jest.Mock).mockResolvedValue({
      play_time: 300,
    });

    const video = {
      paused: true,
      ended: false,
      readyState: 4,
    } as unknown as HTMLVideoElement;
    const artPlayerRef = {
      current: { video },
    } as MutableRefObject<{ video?: HTMLVideoElement } | null>;

    renderHook(() =>
      useLivePlayProgress({
        artPlayerRef,
        currentSource: sampleSource,
        currentChannel: sampleChannel,
      }),
    );

    // 等待初始 getPlayRecordByKey resolve
    await act(async () => {
      await Promise.resolve();
    });

    // 暂停状态跑满 5 分钟也不应触发保存
    await act(async () => {
      jest.advanceTimersByTime(300 * 1000);
    });
    expect(savePlayRecord).not.toHaveBeenCalled();

    // 恢复播放并观看 3 分钟
    Object.defineProperty(video, 'paused', {
      value: false,
      configurable: true,
    });
    await act(async () => {
      jest.advanceTimersByTime(LIVE_PLAY_RECORD_MIN_SECONDS * 1000);
    });

    expect(savePlayRecord).toHaveBeenCalledTimes(1);
    expect(savePlayRecord).toHaveBeenCalledWith(
      'live_cn',
      'live_cctv1',
      expect.objectContaining({
        play_time: 300 + LIVE_PLAY_RECORD_MIN_SECONDS,
      }),
    );
  });
});
