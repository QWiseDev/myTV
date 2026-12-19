/** @jest-environment node */
const mockGetConfig = jest.fn();
const mockFetch = jest.fn();
const mockCache = new Map<string, unknown>();
jest.mock('./config', () => ({ getConfig: mockGetConfig }));
jest.mock('./url-safety', () => ({ safeFetch: mockFetch }));
jest.mock('./db', () => ({
  db: {
    getCache: async (key: string) => structuredClone(mockCache.get(key)),
    setCache: async (key: string, data: unknown) => {
      mockCache.set(key, structuredClone(data));
    },
  },
}));

it('冷启动复用共享频道与冷却记录，重排保持 ID，切换 UA 后重新探活', async () => {
  const originalHealth = process.env.LIVE_HEALTH_CHECK;
  const originalCooldown = process.env.LIVE_HEALTH_DEAD_COOLDOWN_MS;
  process.env.LIVE_HEALTH_CHECK = 'on';
  process.env.LIVE_HEALTH_DEAD_COOLDOWN_MS = '60000';
  const source = {
    key: 'demo',
    url: 'https://example.test/tv',
    name: '直播',
    from: 'custom' as const,
    ua: 'one',
  };
  mockGetConfig.mockResolvedValue({ LiveConfig: [source] });
  const lines = [
    '#EXTINF:-1 tvg-id="a",甲\nhttps://example.test/a',
    '#EXTINF:-1,乙\nhttps://example.test/b',
    '#EXTINF:-1,丙\nhttps://example.test/c',
  ];
  mockFetch.mockImplementation(async () => new Response(lines.join('\n')));
  const probe = jest
    .spyOn(global, 'fetch')
    .mockImplementation(
      async (url) =>
        new Response(null, { status: String(url).endsWith('/c') ? 403 : 200 }),
    );
  try {
    const instance = await import('./live');
    const first = await instance.getCachedLiveChannels('demo');
    expect(first?.channelNumber).toBe(2);
    expect(probe).toHaveBeenCalledTimes(3);
    jest.resetModules();
    const other = await import('./live');
    expect(await other.getCachedLiveChannels('demo')).toEqual(first);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    lines.reverse();
    await other.refreshLiveChannels(source);
    expect(probe).toHaveBeenCalledTimes(2);
    const reordered = await other.getCachedLiveChannels('demo');
    expect(reordered?.channels.map((c) => c.id)).toEqual(
      first?.channels.map((c) => c.id).reverse(),
    );
    source.ua = 'two';
    await other.getCachedLiveChannels('demo');
    expect(probe).toHaveBeenCalledTimes(5);
    await other.refreshLiveChannels(source, { ignoreCooldown: true });
    expect(probe).toHaveBeenCalledTimes(8);
  } finally {
    probe.mockRestore();
    if (originalHealth === undefined) delete process.env.LIVE_HEALTH_CHECK;
    else process.env.LIVE_HEALTH_CHECK = originalHealth;
    if (originalCooldown === undefined)
      delete process.env.LIVE_HEALTH_DEAD_COOLDOWN_MS;
    else process.env.LIVE_HEALTH_DEAD_COOLDOWN_MS = originalCooldown;
  }
});
