/**
 * @jest-environment node
 */

const mockFetchDoubanWithVerification = jest.fn();
const mockDbGetCache = jest.fn();
const mockDbSetCache = jest.fn();

jest.mock('./douban-anti-crawler', () => ({
  fetchDoubanWithVerification: (...args: unknown[]) =>
    mockFetchDoubanWithVerification(...args),
}));

jest.mock('@/lib/db', () => ({
  db: {
    getCache: (...args: unknown[]) => mockDbGetCache(...args),
    setCache: (...args: unknown[]) => mockDbSetCache(...args),
  },
}));

import { getDoubanBackdropByTitle } from './douban-backdrop.server';

describe('getDoubanBackdropByTitle 缓存策略', () => {
  beforeEach(() => {
    mockFetchDoubanWithVerification.mockReset();
    mockDbGetCache.mockReset().mockResolvedValue(null);
    mockDbSetCache.mockReset().mockResolvedValue(undefined);
  });

  it('subject_suggest 瞬时失败（网络异常或 5xx）时不写入 24h miss 缓存', async () => {
    mockFetchDoubanWithVerification.mockRejectedValue(
      new Error('network timeout'),
    );

    const url = await getDoubanBackdropByTitle('瞬时超时剧', '2026');
    expect(url).toBeNull();
    expect(mockDbSetCache).not.toHaveBeenCalled();

    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => null,
    });

    const urlOn503 = await getDoubanBackdropByTitle('限流剧', '2026');
    expect(urlOn503).toBeNull();
    expect(mockDbSetCache).not.toHaveBeenCalled();
  });

  it('subject_suggest 返回确定性空结果时写入 24h miss 缓存', async () => {
    mockFetchDoubanWithVerification.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
    });

    const url = await getDoubanBackdropByTitle('冷门未收录片', '2026');
    expect(url).toBeNull();
    expect(mockDbSetCache).toHaveBeenCalledWith(
      'douban-hero-backdrop_v1:冷门未收录片|2026',
      '',
      24 * 60 * 60,
    );
  });
});
