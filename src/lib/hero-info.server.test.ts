/**
 * @jest-environment node
 */

import { pickBestHorizontalDoubanPhoto } from './douban-backdrop.server';
import { buildTMDBTitleVariants } from './tmdb.client';

const mockIsTMDBEnabled = jest.fn();
const mockGetTMDBHeroInfoByTitle = jest.fn();
const mockGetDoubanBackdropByTitle = jest.fn();

jest.mock('./douban-anti-crawler', () => ({
  fetchDoubanWithVerification: jest.fn(),
}));

jest.mock('@/lib/db', () => ({
  db: {
    getCache: jest.fn().mockResolvedValue(null),
    setCache: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@/lib/tmdb.client', () => {
  const actual = jest.requireActual('@/lib/tmdb.client');
  return {
    ...actual,
    isTMDBEnabled: (...args: unknown[]) => mockIsTMDBEnabled(...args),
    getTMDBHeroInfoByTitle: (...args: unknown[]) =>
      mockGetTMDBHeroInfoByTitle(...args),
  };
});

jest.mock('@/lib/douban-backdrop.server', () => {
  const actual = jest.requireActual('@/lib/douban-backdrop.server');
  return {
    ...actual,
    getDoubanBackdropByTitle: (...args: unknown[]) =>
      mockGetDoubanBackdropByTitle(...args),
  };
});

describe('Banner 横图增强与兜底工具', () => {
  beforeEach(() => {
    mockIsTMDBEnabled.mockReset();
    mockGetTMDBHeroInfoByTitle.mockReset();
    mockGetDoubanBackdropByTitle.mockReset();
  });

  it('buildTMDBTitleVariants 正确剥离资源站季数、画质与括号后缀', () => {
    expect(
      buildTMDBTitleVariants('三体 第1季 国语版 4K（更新至20集）'),
    ).toEqual(['三体 第1季 国语版 4K（更新至20集）', '三体']);
    expect(buildTMDBTitleVariants('流浪地球：飞跃2020特别版')).toEqual([
      '流浪地球：飞跃2020特别版',
      '流浪地球',
    ]);
  });

  it('pickBestHorizontalDoubanPhoto 过滤竖图并优先挑选接近 16:9 的高清横版剧照', () => {
    const picked = pickBestHorizontalDoubanPhoto([
      {
        image: {
          large: { url: 'https://img/portrait.jpg', width: 600, height: 900 },
        },
      },
      {
        image: {
          large: { url: 'https://img/wide-small.jpg', width: 640, height: 360 },
        },
      },
      {
        image: {
          large: { url: 'https://img/wide-hd.jpg', width: 1920, height: 1080 },
        },
      },
    ]);
    expect(picked).toBe('https://img/wide-hd.jpg');
  });

  it('resolveHeroInfoByTitle 在 TMDB 无横图时降级豆瓣剧照并保留 TMDB 简介/主演', async () => {
    mockIsTMDBEnabled.mockResolvedValue(true);
    mockGetTMDBHeroInfoByTitle.mockResolvedValue({
      backdrop: '',
      overview: '这是一段简介',
      genres: ['剧情'],
      cast: ['张三'],
    });
    mockGetDoubanBackdropByTitle.mockResolvedValue(
      '/api/image-proxy?url=https%3A%2F%2Fimg%2Fdouban-still.jpg',
    );

    const { resolveHeroInfoByTitle } = await import('./hero-info.server');
    const info = await resolveHeroInfoByTitle('国产剧', '2026', 12345);

    expect(info).toEqual({
      backdrop: '/api/image-proxy?url=https%3A%2F%2Fimg%2Fdouban-still.jpg',
      overview: '这是一段简介',
      tagline: undefined,
      genres: ['剧情'],
      cast: ['张三'],
      director: undefined,
    });
    expect(mockGetDoubanBackdropByTitle).toHaveBeenCalledWith(
      '国产剧',
      '2026',
      12345,
    );
  });

  it('TMDB 未启用时仍可直接使用豆瓣剧照作为 Banner 横图', async () => {
    mockIsTMDBEnabled.mockResolvedValue(false);
    mockGetDoubanBackdropByTitle.mockResolvedValue(
      '/api/image-proxy?url=https%3A%2F%2Fimg%2Fdouban-only.jpg',
    );

    const { resolveHeroInfoByTitle } = await import('./hero-info.server');
    const info = await resolveHeroInfoByTitle('热播综艺', '2026');

    expect(info?.backdrop).toBe(
      '/api/image-proxy?url=https%3A%2F%2Fimg%2Fdouban-only.jpg',
    );
    expect(mockGetTMDBHeroInfoByTitle).not.toHaveBeenCalled();
  });
});
