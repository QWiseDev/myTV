import { act, renderHook, waitFor } from '@testing-library/react';

import { useShortVideoFeed } from './useShortVideoFeed';
import { useShortVideoPlayer } from './useShortVideoPlayer';
import {
  CATEGORIES,
  resolveDirectVideoUrl,
  type VideoItem,
} from '../constants';

jest.mock('../constants', () => {
  const actual = jest.requireActual('../constants');
  return {
    ...actual,
    resolveDirectVideoUrl: jest.fn(),
  };
});

const mockedResolveDirectVideoUrl = jest.mocked(resolveDirectVideoUrl);

describe('useShortVideoPlayer & useShortVideoFeed regressions', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('useShortVideoPlayer 在追加预取视频或切换倍速时不重新调用 play()，仅切集时自动播放', () => {
    const stageEl = document.createElement('div');
    const stageRef = { current: stageEl };
    const videoEl = document.createElement('video');
    const playSpy = jest
      .spyOn(videoEl, 'play')
      .mockImplementation(() => Promise.resolve());

    const initialVideos: VideoItem[] = [
      { id: 'v1', url: 'https://example.com/1.mp4', timestamp: 1 },
    ];

    const { result, rerender } = renderHook(
      ({
        videos,
        currentIndex,
      }: {
        videos: VideoItem[];
        currentIndex: number;
      }) => {
        const hook = useShortVideoPlayer({
          stageRef,
          videos,
          currentIndex,
          skipToNext: jest.fn(),
        });
        hook.centerVideoRef.current = videoEl;
        return hook;
      },
      { initialProps: { videos: initialVideos, currentIndex: 0 } },
    );

    expect(playSpy).toHaveBeenCalledTimes(1);

    // 模拟用户暂停后后台预加载追加视频
    act(() => {
      rerender({
        videos: [
          ...initialVideos,
          { id: 'v2', url: 'https://example.com/2.mp4', timestamp: 2 },
        ],
        currentIndex: 0,
      });
    });
    expect(playSpy).toHaveBeenCalledTimes(1);

    // 调整倍速仅更新 playbackRate，不恢复播放
    act(() => {
      result.current.setRate(1.5);
    });
    expect(videoEl.playbackRate).toBe(1.5);
    expect(playSpy).toHaveBeenCalledTimes(1);

    // 真正切到下一条新视频时调用 play()
    act(() => {
      rerender({
        videos: [
          ...initialVideos,
          { id: 'v2', url: 'https://example.com/2.mp4', timestamp: 2 },
        ],
        currentIndex: 1,
      });
    });
    expect(playSpy).toHaveBeenCalledTimes(2);
  });

  it('useShortVideoFeed 切换栏目时丢弃旧栏目的失败结果且不覆盖新栏目锁', async () => {
    let rejectCategoryA!: (err: Error) => void;
    const categoryAPromise = new Promise<string>((_resolve, reject) => {
      rejectCategoryA = reject;
    });
    let resolveCategoryB!: (url: string) => void;
    const categoryBPromise = new Promise<string>((resolve) => {
      resolveCategoryB = resolve;
    });

    mockedResolveDirectVideoUrl.mockReset();
    mockedResolveDirectVideoUrl
      .mockImplementationOnce(() => categoryAPromise)
      .mockImplementationOnce(() => categoryBPromise)
      .mockResolvedValue('https://example.com/extra.mp4');

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const { result } = renderHook(() => useShortVideoFeed());

    expect(mockedResolveDirectVideoUrl).toHaveBeenCalledTimes(1);

    // 快速切换到第二个栏目
    act(() => {
      result.current.setSelectedCategory(CATEGORIES[1].id);
    });
    expect(mockedResolveDirectVideoUrl).toHaveBeenCalledTimes(2);

    // 旧栏目请求延迟失败，不得将 error 污染到新栏目
    await act(async () => {
      rejectCategoryA(new Error('network fail'));
      await Promise.resolve();
    });
    expect(result.current.error).toBeNull();

    // 新栏目正常返回
    await act(async () => {
      resolveCategoryB('https://example.com/b1.mp4');
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.videos.length).toBeGreaterThanOrEqual(1);
    });
    expect(result.current.videos[0].url).toBe('https://example.com/b1.mp4');
    expect(result.current.error).toBeNull();
    expect(errorSpy).toHaveBeenCalled();
  });
});
