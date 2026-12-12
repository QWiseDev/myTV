import { smartCache } from '@/lib/media/smart-cache';
import type { SearchResult } from '@/lib/types';

import { markSourceFailedAndFindNext } from './sourceFailover';

function createSource(overrides: Partial<SearchResult>): SearchResult {
  return {
    id: 'id',
    title: 'title',
    poster: '',
    episodes: [],
    episodes_titles: [],
    source: 'src',
    source_name: 'Source',
    year: '2024',
    ...overrides,
  };
}

describe('sourceFailover', () => {
  test('marks only the current source as failed', () => {
    const current = createSource({ source: 's1', id: 'a' });
    const other = createSource({ source: 's2', id: 'b' });

    const result = markSourceFailedAndFindNext([current, other], {
      source: 's1',
      id: 'a',
    });

    expect(result.sources[0]).toEqual({ ...current, failed: true });
    expect(result.sources[1]).toBe(other);
  });

  test('returns the first non-failed source after marking current failed', () => {
    const current = createSource({ source: 's1', id: 'a' });
    const failed = createSource({ source: 's2', id: 'b', failed: true });
    const next = createSource({ source: 's3', id: 'c' });

    const result = markSourceFailedAndFindNext([current, failed, next], {
      source: 's1',
      id: 'a',
    });

    expect(result.nextSource).toBe(next);
  });

  test('does not return the current source as the next source', () => {
    const current = createSource({ source: 's1', id: 'a' });

    const result = markSourceFailedAndFindNext([current], {
      source: 's1',
      id: 'a',
    });

    expect(result.nextSource).toBeNull();
  });

  test('returns null when every alternative source has failed', () => {
    const current = createSource({ source: 's1', id: 'a' });
    const failed = createSource({ source: 's2', id: 'b', failed: true });

    const result = markSourceFailedAndFindNext([current, failed], {
      source: 's1',
      id: 'a',
    });

    expect(result.nextSource).toBeNull();
  });

  test('同一集播放地址相同的源一并标记失败，避免在同一条坏链上试错', () => {
    const current = createSource({
      source: 's1',
      id: 'a',
      episodes: [
        'https://cdn.example/ep1.m3u8',
        'https://cdn.example/ep2.m3u8',
      ],
    });
    const sameCdn = createSource({
      source: 's2',
      id: 'b',
      episodes: [
        'https://cdn.example/ep1.m3u8',
        'https://other.example/ep2.m3u8',
      ],
    });
    const healthy = createSource({
      source: 's3',
      id: 'c',
      episodes: ['https://healthy.example/ep1.m3u8'],
    });

    const result = markSourceFailedAndFindNext(
      [current, sameCdn, healthy],
      { source: 's1', id: 'a' },
      { failedUrl: 'https://cdn.example/ep1.m3u8', episodeIndex: 0 },
    );

    expect(result.sources[0].failed).toBe(true);
    expect(result.sources[1].failed).toBe(true);
    expect(result.sources[2].failed).toBeUndefined();
    expect(result.nextSource).toBe(healthy);
  });

  test('未提供失败地址时保持原行为', () => {
    const current = createSource({
      source: 's1',
      id: 'a',
      episodes: ['https://cdn.example/ep1.m3u8'],
    });
    const other = createSource({
      source: 's2',
      id: 'b',
      episodes: ['https://cdn.example/ep1.m3u8'],
    });

    const result = markSourceFailedAndFindNext([current, other], {
      source: 's1',
      id: 'a',
    });

    expect(result.sources[1].failed).toBeUndefined();
    expect(result.nextSource).toBe(other);
  });

  test('优先选择 smartCache 中更稳定且速度更快的备用源', () => {
    const current = createSource({
      source: 's1',
      id: 'a',
      episodes: ['https://bad.example/ep1.m3u8'],
    });
    const slowBackup = createSource({
      source: 's2',
      id: 'b',
      episodes: ['https://slow-cdn.example/ep1.m3u8'],
    });
    const fastBackup = createSource({
      source: 's3',
      id: 'c',
      episodes: ['https://fast-cdn.example/ep1.m3u8'],
    });

    smartCache.set('https://slow-cdn.example/ep1.m3u8', {
      quality: '1080p',
      loadSpeed: '300 KB/s',
      pingTime: 1800,
      success: false,
    });
    smartCache.set('https://fast-cdn.example/ep1.m3u8', {
      quality: '1080p',
      loadSpeed: '5.0 MB/s',
      pingTime: 120,
      success: true,
    });

    const result = markSourceFailedAndFindNext(
      [current, slowBackup, fastBackup],
      { source: 's1', id: 'a' },
      { failedUrl: 'https://bad.example/ep1.m3u8', episodeIndex: 0 },
    );

    expect(result.nextSource).toBe(fastBackup);
  });

  test('已知全失败域名的评分低于未测过的备用源，避免重试已知故障源', () => {
    const current = createSource({
      source: 's1',
      id: 'a',
      episodes: ['https://cur-bad.example/ep1.m3u8'],
    });
    const knownBroken = createSource({
      source: 's2',
      id: 'b',
      episodes: ['https://always-fail.example/ep1.m3u8'],
    });
    const untested = createSource({
      source: 's3',
      id: 'c',
      episodes: ['https://fresh-untested.example/ep1.m3u8'],
    });

    smartCache.set('https://always-fail.example/ep1.m3u8', {
      quality: '未知',
      loadSpeed: '未知',
      pingTime: 50,
      success: false,
    });

    const result = markSourceFailedAndFindNext(
      [current, knownBroken, untested],
      { source: 's1', id: 'a' },
      { failedUrl: 'https://cur-bad.example/ep1.m3u8', episodeIndex: 0 },
    );

    expect(result.nextSource).toBe(untested);
  });

  test('自动换源跳过缺少当前集数的备用源，避免观看最后一集时回跳第 1 集', () => {
    const current = createSource({
      source: 's1',
      id: 'a',
      episodes: [
        'https://s1.example/ep1.m3u8',
        'https://s1.example/ep2.m3u8',
        'https://s1.example/ep3.m3u8',
      ],
    });
    const outdatedBackup = createSource({
      source: 's2',
      id: 'b',
      episodes: ['https://s2.example/ep1.m3u8', 'https://s2.example/ep2.m3u8'],
    });
    const fullBackup = createSource({
      source: 's3',
      id: 'c',
      episodes: [
        'https://s3.example/ep1.m3u8',
        'https://s3.example/ep2.m3u8',
        'https://s3.example/ep3.m3u8',
      ],
    });

    const resultWithFull = markSourceFailedAndFindNext(
      [current, outdatedBackup, fullBackup],
      { source: 's1', id: 'a' },
      { failedUrl: 'https://s1.example/ep3.m3u8', episodeIndex: 2 },
    );
    expect(resultWithFull.nextSource).toBe(fullBackup);

    const resultWithoutFull = markSourceFailedAndFindNext(
      [current, outdatedBackup],
      { source: 's1', id: 'a' },
      { failedUrl: 'https://s1.example/ep3.m3u8', episodeIndex: 2 },
    );
    expect(resultWithoutFull.nextSource).toBeNull();
  });
});
