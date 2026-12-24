import { runWithConcurrency } from './concurrency';

describe('runWithConcurrency', () => {
  test('handles empty input without invoking worker', async () => {
    const worker = jest.fn();
    await runWithConcurrency([], 4, worker);
    expect(worker).not.toHaveBeenCalled();
  });

  test('respects maximum concurrency and processes all items', async () => {
    const items = [1, 2, 3, 4, 5, 6, 7];
    let inFlight = 0;
    let peak = 0;
    const processed: number[] = [];

    await runWithConcurrency(items, 3, async (item) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      processed.push(item);
      inFlight -= 1;
    });

    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
    expect(processed.sort((a, b) => a - b)).toEqual(items);
  });
});
