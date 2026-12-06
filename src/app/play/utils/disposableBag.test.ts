import {
  attachPlayerDisposableBag,
  createDisposableBag,
  disposePlayerResources,
} from './disposableBag';

describe('disposableBag', () => {
  test('disposes registered callbacks in LIFO order once and isolates errors', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const order: string[] = [];
    const bag = createDisposableBag();

    bag.add(() => order.push('first'));
    bag.add(() => {
      order.push('throws');
      throw new Error('boom');
    });
    bag.add(() => order.push('last'));

    expect(bag.size).toBe(3);
    bag.dispose();
    bag.dispose();

    expect(order).toEqual(['last', 'throws', 'first']);
    expect(bag.isDisposed).toBe(true);
    expect(bag.size).toBe(0);

    // adding after dispose runs immediately
    const late = jest.fn();
    bag.add(late);
    expect(late).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  test('attachPlayerDisposableBag wraps destroy only once and runs bag before raw destroy', () => {
    const events: string[] = [];
    const rawDestroy = jest.fn((_removeHtml?: boolean) => {
      events.push('rawDestroy');
    });
    const player = { destroy: rawDestroy };

    const bag1 = attachPlayerDisposableBag(player);
    const bag2 = attachPlayerDisposableBag(player);
    expect(bag1).toBe(bag2);

    bag1.add(() => events.push('cleanup-a'));
    bag1.add(() => events.push('cleanup-b'));

    player.destroy(false);
    disposePlayerResources(player);

    expect(events).toEqual(['cleanup-b', 'cleanup-a', 'rawDestroy']);
    expect(rawDestroy).toHaveBeenCalledWith(false);
  });
});
