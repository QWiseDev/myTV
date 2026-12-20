import type { SearchResult } from '@/lib/types';

import { createSourceFailureCoordinator } from './playerSessionLifecycle';
import type { PlayArtplayer, PlayerSessionHost } from './playerTypes';

function createSource(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    id: 'id-1',
    source: 'site-a',
    source_name: '站点 A',
    title: '测试剧集',
    poster: '',
    episodes: ['https://a.example/1.m3u8'],
    episodes_titles: ['第1集'],
    year: '2026',
    ...overrides,
  };
}

describe('createSourceFailureCoordinator lazy failover', () => {
  test('triggers loadAvailableSources once when current source fails with no local backup', async () => {
    const primary = createSource({ id: 'id-1', source: 'site-a' });
    const backup = createSource({
      id: 'id-2',
      source: 'site-b',
      source_name: '站点 B',
      episodes: ['https://b.example/1.m3u8'],
    });

    const availableSourcesRef = { current: [primary] };
    const handleSourceChange = jest.fn();
    const setAvailableSources = jest.fn((updater) => {
      availableSourcesRef.current =
        typeof updater === 'function'
          ? updater(availableSourcesRef.current)
          : updater;
    });

    const loadAvailableSources = jest.fn(async () => {
      availableSourcesRef.current = [primary, backup];
      return true;
    });

    const artPlayer = {
      notice: { show: '' },
    } as unknown as PlayArtplayer;

    const host: PlayerSessionHost = {
      videoUrl: 'https://a.example/1.m3u8',
      videoTitle: '测试剧集',
      videoCover: '',
      detail: primary,
      currentSource: 'site-a',
      currentId: 'id-1',
      currentEpisodeIndex: 0,
      artPlayerRef: { current: artPlayer },
      availableSourcesRef,
      currentEpisodeIndexRef: { current: 0 },
      resumeTimeRef: { current: null },
      switchPromiseRef: { current: null },
      danmuPluginStateRef: { current: null },
      isSourceChangingRef: { current: false },
      sourceChangeOwnerRef: { current: null },
      isEpisodeChangingRef: { current: false },
      setAvailableSources,
      setLoading: jest.fn(),
      setIsVideoLoading: jest.fn(),
      handleSourceChange,
      loadAvailableSources,
      ensureVideoSource: jest.fn(),
      cleanupPlayer: jest.fn(),
    };

    const lazyFailoverSearchAttemptedRef = { current: false };
    const coordinator = createSourceFailureCoordinator({
      mediaSession: 1,
      mediaSessionRef: { current: 1 },
      sourceFailureHandledRef: { current: false },
      mediaLoadingTimeoutRef: { current: null },
      dynamicBufferRef: { current: null },
      latestParamsRef: { current: host },
      lazyFailoverSearchAttemptedRef,
    });

    coordinator.handleCurrentSourceFailure('播放失败，没有更多播放源了');

    expect(loadAvailableSources).toHaveBeenCalledTimes(1);
    expect(artPlayer.notice.show).toBe('当前源不可用，正在搜索其他播放源...');

    await Promise.resolve();
    await Promise.resolve();

    expect(handleSourceChange).toHaveBeenCalledTimes(1);
    expect(handleSourceChange).toHaveBeenCalledWith(
      'site-b',
      'id-2',
      '测试剧集',
      { initiatedBy: 'auto' },
    );
  });

  test('preserves pre-destroy resumeTime in resumeTimeRef when auto-failing over', () => {
    const primary = createSource({ id: 'id-1', source: 'site-a' });
    const backup = createSource({
      id: 'id-2',
      source: 'site-b',
      source_name: '站点 B',
      episodes: ['https://b.example/1.m3u8'],
    });
    const availableSourcesRef = { current: [primary, backup] };
    const resumeTimeRef = { current: null as number | null };
    const handleSourceChange = jest.fn();

    const host: PlayerSessionHost = {
      videoUrl: 'https://a.example/1.m3u8',
      videoTitle: '测试剧集',
      videoCover: '',
      detail: primary,
      currentSource: 'site-a',
      currentId: 'id-1',
      currentEpisodeIndex: 0,
      artPlayerRef: {
        current: {
          currentTime: 0,
          notice: { show: '' },
        } as unknown as PlayArtplayer,
      },
      availableSourcesRef,
      currentEpisodeIndexRef: { current: 0 },
      resumeTimeRef,
      switchPromiseRef: { current: null },
      danmuPluginStateRef: { current: null },
      isSourceChangingRef: { current: false },
      sourceChangeOwnerRef: { current: null },
      isEpisodeChangingRef: { current: false },
      setAvailableSources: jest.fn(),
      setLoading: jest.fn(),
      setIsVideoLoading: jest.fn(),
      handleSourceChange,
      ensureVideoSource: jest.fn(),
      cleanupPlayer: jest.fn(),
    };

    const coordinator = createSourceFailureCoordinator({
      mediaSession: 1,
      mediaSessionRef: { current: 1 },
      sourceFailureHandledRef: { current: false },
      mediaLoadingTimeoutRef: { current: null },
      dynamicBufferRef: { current: null },
      latestParamsRef: { current: host },
    });

    coordinator.handleCurrentSourceFailure('上游 503', {
      allowAutoSwitch: true,
      resumeTime: 615,
    });

    expect(resumeTimeRef.current).toBe(615);
    expect(handleSourceChange).toHaveBeenCalledWith(
      'site-b',
      'id-2',
      '测试剧集',
      { initiatedBy: 'auto' },
    );
  });
});
