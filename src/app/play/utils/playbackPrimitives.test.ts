import { asRecord, getForwardBufferedSeconds } from './playbackPrimitives';

describe('playbackPrimitives', () => {
  test('asRecord returns object for non-null objects and null for primitives', () => {
    const obj = { a: 1 };
    expect(asRecord(obj)).toBe(obj);
    expect(asRecord(null)).toBeNull();
    expect(asRecord(undefined)).toBeNull();
    expect(asRecord('text')).toBeNull();
    expect(asRecord(42)).toBeNull();
  });

  test('getForwardBufferedSeconds finds continuous buffered range ahead of currentTime', () => {
    const mockBuffered = {
      length: 2,
      start: (i: number) => (i === 0 ? 0 : 10),
      end: (i: number) => (i === 0 ? 5 : 42.5),
    } as TimeRanges;

    expect(
      getForwardBufferedSeconds({ buffered: mockBuffered, currentTime: 12 }),
    ).toBeCloseTo(30.5, 2);
    expect(
      getForwardBufferedSeconds({ buffered: mockBuffered, currentTime: 0 }, 12),
    ).toBeCloseTo(30.5, 2);
    expect(getForwardBufferedSeconds(null)).toBe(0);
  });
});
