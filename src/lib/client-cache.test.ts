import { ClientCache } from './client-cache';

describe('ClientCache', () => {
  beforeEach(() => {
    ClientCache.clearMemory();
    global.fetch = jest.fn();
  });

  it('reuses cached GET results in memory', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ data: { title: 'cached' } }),
    });

    await expect(ClientCache.get('home-key')).resolves.toEqual({
      title: 'cached',
    });
    await expect(ClientCache.get('home-key')).resolves.toEqual({
      title: 'cached',
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('dedupes concurrent GET requests for the same key', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ data: ['one'] }),
    });

    const [first, second] = await Promise.all([
      ClientCache.get('same-key'),
      ClientCache.get('same-key'),
    ]);

    expect(first).toEqual(['one']);
    expect(second).toEqual(['one']);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('清空后旧请求的 401 不会移除同键的新请求', async () => {
    let finish!: (response: Response) => void;
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      );
    const previous = ClientCache.get('key');
    ClientCache.clearMemory();
    const current = ClientCache.get('key');
    await expect(previous).resolves.toBeNull();
    const shared = ClientCache.get('key');
    finish(Response.json({ data: 'fresh' }));
    await expect(Promise.all([current, shared])).resolves.toEqual([
      'fresh',
      'fresh',
    ]);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});
