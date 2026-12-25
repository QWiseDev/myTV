import type { EpisodeSkipConfig } from '@/lib/db.client';

import {
  buildBatchSkipSegments,
  createDefaultBatchSettings,
  MIN_DEFAULT_SKIP_DURATION_SECONDS,
  resolveActualSegments,
  resolveEffectiveSkipSegments,
} from './skipConfigUtils';

describe('skipConfigUtils', () => {
  test('resolveEffectiveSkipSegments returns empty when not loaded or short video without config', () => {
    const batchSettings = createDefaultBatchSettings({
      autoSkip: true,
      autoNextEpisode: true,
    });
    expect(
      resolveEffectiveSkipSegments({
        skipConfigLoaded: false,
        skipConfig: null,
        batchSettings,
        duration: 1200,
      }),
    ).toEqual([]);
    expect(
      resolveEffectiveSkipSegments({
        skipConfigLoaded: true,
        skipConfig: null,
        batchSettings,
        duration: MIN_DEFAULT_SKIP_DURATION_SECONDS - 1,
      }),
    ).toEqual([]);
  });

  test('resolveEffectiveSkipSegments builds default opening/ending and filters short remaining configs', () => {
    const batchSettings = createDefaultBatchSettings({
      autoSkip: false,
      autoNextEpisode: true,
    });
    expect(
      resolveEffectiveSkipSegments({
        skipConfigLoaded: true,
        skipConfig: null,
        batchSettings,
        duration: 1200,
      }),
    ).toEqual([
      { type: 'opening', start: 0, end: 90, autoSkip: false },
      {
        type: 'ending',
        start: 1080,
        end: 1200,
        autoSkip: false,
        autoNextEpisode: true,
        mode: 'remaining',
        remainingTime: 120,
      },
    ]);

    const configWithRemaining: EpisodeSkipConfig = {
      source: 's',
      id: '1',
      title: 't',
      updated_time: 1,
      segments: [
        {
          type: 'ending',
          start: 0,
          end: 120,
          mode: 'remaining',
          remainingTime: 120,
        },
      ],
    };
    expect(
      resolveEffectiveSkipSegments({
        skipConfigLoaded: true,
        skipConfig: configWithRemaining,
        batchSettings,
        duration: 100,
      }),
    ).toEqual([]);
    expect(
      resolveEffectiveSkipSegments({
        skipConfigLoaded: true,
        skipConfig: configWithRemaining,
        batchSettings,
        duration: 500,
      }),
    ).toEqual([
      expect.objectContaining({ type: 'ending', start: 380, end: 500 }),
    ]);
  });

  test('buildBatchSkipSegments validates opening/ending ranges and builds segments', () => {
    const base = createDefaultBatchSettings({
      autoSkip: true,
      autoNextEpisode: false,
    });
    expect(
      buildBatchSkipSegments(
        { ...base, openingStart: '2:00', openingEnd: '1:00' },
        1200,
      ),
    ).toEqual({ ok: false, error: '片头开始时间必须小于结束时间' });
    expect(
      buildBatchSkipSegments(
        {
          ...base,
          openingStart: '',
          openingEnd: '',
          endingMode: 'absolute',
          endingStart: '10:00',
          endingEnd: '9:00',
        },
        1200,
      ),
    ).toEqual({ ok: false, error: '片尾开始时间必须小于结束时间' });
    expect(
      buildBatchSkipSegments(
        { ...base, openingStart: '', openingEnd: '', endingStart: '' },
        1200,
      ),
    ).toEqual({ ok: false, error: '请至少设置片头或片尾时间' });

    const built = buildBatchSkipSegments(
      { ...base, endingMode: 'remaining', endingStart: '2:00', endingEnd: '' },
      1200,
    );
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.segments).toHaveLength(2);
      expect(built.segments[1]).toEqual(
        expect.objectContaining({ start: 1080, end: 1200, remainingTime: 120 }),
      );
    }
  });

  test('resolveActualSegments maps remaining ending segments when duration > 0', () => {
    const config: EpisodeSkipConfig = {
      source: 's',
      id: '1',
      title: 't',
      updated_time: 1,
      segments: [
        { type: 'opening', start: 5, end: 85 },
        {
          type: 'ending',
          start: 0,
          end: 90,
          mode: 'remaining',
          remainingTime: 90,
        },
      ],
    };
    expect(resolveActualSegments(config, 1000)).toEqual([
      { type: 'opening', start: 5, end: 85 },
      {
        type: 'ending',
        start: 910,
        end: 1000,
        mode: 'remaining',
        remainingTime: 90,
      },
    ]);
  });
});
