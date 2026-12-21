import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import React from 'react';

jest.mock('next/image', () => ({
  __esModule: true,
  default: (
    props: Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
      fill?: boolean;
      priority?: boolean;
      unoptimized?: boolean;
      src: string | { src: string };
    },
  ) => {
    const { src, ...imageProps } = props;
    delete imageProps.fill;
    delete imageProps.priority;
    delete imageProps.unoptimized;

    return React.createElement('img', {
      ...imageProps,
      src: typeof src === 'string' ? src : src.src,
    });
  },
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// 豆瓣预告片客户端缓存：按 doubanId 模拟「有无预告片」，支撑帧序重排断言
jest.mock('@/lib/douban-trailer.client', () => {
  const store = new Map<number, string | null>();
  return {
    __trailerStore: store,
    fetchDoubanTrailer: async (doubanId: number) => {
      const url =
        doubanId === 100 ? `/api/douban/trailer/video?id=${doubanId}` : null;
      store.set(doubanId, url);
      return url;
    },
    peekCachedDoubanTrailer: (doubanId: number) => store.get(doubanId),
  };
});

import type { DoubanItem } from '@/lib/types';

import HeroCarousel from './HeroCarousel';

// jsdom 无 fetch：模拟 TMDB 接口不可用，验证降级路径
beforeEach(() => {
  global.fetch = jest.fn(() =>
    Promise.resolve({
      ok: false,
      json: () => Promise.resolve(null),
    } as unknown as Response),
  );
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** 缩略图卡片 aria-label 序列（容器查询：绕开 byRole 对 aria-hidden 帧内链接的过滤） */
function thumbLabels(): string[] {
  return Array.from(
    document.querySelectorAll('.scrollbar-hide a[aria-label]'),
  ).map((a) => a.getAttribute('aria-label') as string);
}

const MOVIES: DoubanItem[] = [
  {
    id: '1',
    title: '热门电影一',
    poster: 'https://img/poster1.jpg',
    rate: '8.5',
    year: '2026',
  },
  {
    id: '2',
    title: '热门电影二',
    poster: 'https://img/poster2.jpg',
    rate: '7.2',
    year: '2025',
  },
  {
    id: '3',
    title: '热门电影三',
    poster: 'https://img/poster3.jpg',
    rate: '6.1',
    year: '2024',
  },
];

describe('HeroCarousel', () => {
  it('renders up to 4 continue items as the leading slides with movies filling the rest', () => {
    render(
      <HeroCarousel
        continueItems={[
          {
            key: 'src1+id1',
            title: '追更剧一',
            poster: 'https://img/cover1.jpg',
            episodeLabel: '看到第 3 集 / 共 20 集',
            href: '/play?source=src1&id=id1&title=x',
          },
          {
            key: 'src2+id2',
            title: '追更剧二',
            poster: 'https://img/cover2.jpg',
            episodeLabel: '看到第 5 集 / 共 12 集',
            href: '/play?source=src2&id=id2&title=y',
          },
          {
            key: 'src3+id3',
            title: '追更剧三',
            poster: 'https://img/cover3.jpg',
            href: '/play?source=src3&id=id3&title=z',
          },
          {
            key: 'src4+id4',
            title: '追更剧四',
            poster: 'https://img/cover4.jpg',
            episodeLabel: '看到第 2 集 / 共 8 集',
            href: '/play?source=src4&id=id4&title=w',
          },
        ]}
        movies={MOVIES}
      />,
    );

    expect(
      screen.getByRole('heading', { name: '追更剧一' }),
    ).toBeInTheDocument();
    expect(screen.getByText('看到第 3 集 / 共 20 集')).toBeInTheDocument();
    expect(screen.getByText('看到第 2 集 / 共 8 集')).toBeInTheDocument();
    // 爱奇艺式交互：无独立播放按钮，整帧覆盖链接 + 缩略图卡片都可点击播放
    expect(screen.queryByText('继续播放')).not.toBeInTheDocument();
    expect(screen.queryByText('立即播放')).not.toBeInTheDocument();
    // 帧序：4 条继续追在前，热门电影补足剩余帧位（4 + 3 = 7 帧）
    expect(thumbLabels()).toHaveLength(7);
    // 非当前帧带 aria-hidden，经移动端圆点切到电影三帧后标题才可查
    fireEvent.click(screen.getByRole('button', { name: '帧位7：热门电影三' }));
    expect(
      screen.getByRole('heading', { name: '热门电影三' }),
    ).toBeInTheDocument();
  });

  it('skips slides with duplicate titles (movies colliding with continue items)', () => {
    render(
      <HeroCarousel
        continueItems={[
          {
            key: 'src1+id1',
            title: '追更剧一',
            poster: 'https://img/cover1.jpg',
            episodeLabel: '看到第 3 集 / 共 20 集',
            href: '/play?source=src1&id=id1&title=x',
          },
        ]}
        movies={[
          {
            id: 'dup',
            title: '追更剧一',
            poster: 'https://img/dup.jpg',
            rate: '9.0',
            year: '2026',
          },
          ...MOVIES,
        ]}
      />,
    );

    // 重名电影被跳过：1 继续追 + 3 电影 = 4 帧
    expect(thumbLabels()).toHaveLength(4);
    expect(screen.queryByText('9.0分')).not.toBeInTheDocument();
  });

  it('renders movies as leading slides when fewer continue items exist', () => {
    render(
      <HeroCarousel
        continueItems={[
          {
            key: 'src1+id1',
            title: '追更剧',
            poster: 'https://img/cover.jpg',
            episodeLabel: '看到第 3 集 / 共 20 集',
            href: '/play?source=src1&id=id1&title=x',
          },
        ]}
        movies={MOVIES}
      />,
    );

    expect(screen.getByRole('heading', { name: '追更剧' })).toBeInTheDocument();
    expect(screen.getByText('看到第 3 集 / 共 20 集')).toBeInTheDocument();
    // 指示条数量 = 继续追 + 电影（1 + 3 = 4 帧）
    expect(thumbLabels()).toHaveLength(4);
  });

  it('renders only movie slides without continue item and links to play page', () => {
    render(<HeroCarousel movies={MOVIES} />);

    expect(
      screen.getByRole('heading', { name: '热门电影一' }),
    ).toBeInTheDocument();
    // active 帧的整帧覆盖链接（aria-hidden 帧内链接被 byRole 过滤）
    const playLinks = screen.getAllByRole('link', {
      name: '播放 热门电影一',
    });
    expect(playLinks.length).toBeGreaterThanOrEqual(1);
    expect(playLinks[0]).toHaveAttribute(
      'href',
      '/play?title=%E7%83%AD%E9%97%A8%E7%94%B5%E5%BD%B1%E4%B8%80&year=2026&douban_id=1&stype=movie',
    );
    // 缩略图卡片与整帧覆盖链接共用同一播放地址
    const firstThumb = document.querySelector('.scrollbar-hide a[href]');
    expect(firstThumb).toHaveAttribute(
      'href',
      '/play?title=%E7%83%AD%E9%97%A8%E7%94%B5%E5%BD%B1%E4%B8%80&year=2026&douban_id=1&stype=movie',
    );
  });

  it('renders TMDB enriched info (overview/genres/cast/director) when API responds', async () => {
    (global.fetch as jest.Mock).mockImplementationOnce(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            info: {
              热门电影一: {
                backdrop: 'https://image.tmdb.org/t/p/w1280/abc.jpg',
                overview: '这是一段剧情简介。',
                genres: ['科幻', '冒险', '动作'],
                cast: ['演员甲', '演员乙', '演员丙', '演员丁'],
                director: '导演甲',
              },
              热门电影二: null,
            },
          }),
      }),
    );

    render(<HeroCarousel movies={MOVIES} />);

    // 爱奇艺式文案：类型行 + 年份行独立显示
    expect(await screen.findByText('科幻 · 冒险 · 动作')).toBeInTheDocument();
    expect(screen.getByText('2026')).toBeInTheDocument();
    // 主演 ｜ 简介合并为一行（导演行并入后台数据不直接展示）
    expect(
      screen.getByText(/演员甲 演员乙 演员丙 ｜ 这是一段剧情简介。/),
    ).toBeInTheDocument();
    // 无信息帧降级：仅显示年份
    expect(screen.getByText('2025')).toBeInTheDocument();
  });

  it('shows skeleton while loading without data and nothing when idle-empty', () => {
    const { container, rerender } = render(
      <HeroCarousel movies={[]} loading />,
    );
    expect(container.querySelector('.animate-pulse')).toBeInTheDocument();

    rerender(<HeroCarousel movies={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('switches slide via mobile dots and hides desktop arrows', () => {
    const { container } = render(<HeroCarousel movies={MOVIES} />);

    // 桌面端左右箭头已移除（爱奇艺式：缩略图 hover 切换 + 自动轮播）
    expect(container.querySelector('[aria-label="上一张"]')).toBeNull();
    expect(container.querySelector('[aria-label="下一张"]')).toBeNull();

    // 移动端圆点保留切帧能力
    fireEvent.click(screen.getByRole('button', { name: '帧位3：热门电影三' }));
    expect(
      screen.getByRole('heading', { name: '热门电影三' }),
    ).toBeInTheDocument();

    // 圆点循环：从最后一帧再点第一帧圆点回到开头
    fireEvent.click(screen.getByRole('button', { name: '帧位1：热门电影一' }));
    expect(
      screen.getByRole('heading', { name: '热门电影一' }),
    ).toBeInTheDocument();
  });

  it('switches slide on thumbnail hover (iqiyi-style preview)', () => {
    render(<HeroCarousel movies={MOVIES} />);

    // 鼠标移到第二张卡片上，banner 即切到该帧
    fireEvent.mouseEnter(screen.getByRole('link', { name: '播放 热门电影二' }));
    expect(
      screen.getByRole('heading', { name: '热门电影二' }),
    ).toBeInTheDocument();
  });

  it.each(['focus', 'hover'])(
    'keeps the ended trailer selected while %s remains inside, then resumes',
    async (remainingInteraction) => {
      jest.useFakeTimers();
      try {
        const { container } = render(
          <>
            <HeroCarousel movies={[{ ...MOVIES[0], id: '100' }, MOVIES[1]]} />
            <button>离开轮播</button>
          </>,
        );
        await act(async () => {});

        const region = screen.getByRole('region', { name: '推荐' });
        const playLink = screen.getAllByRole('link', {
          name: '播放 热门电影一',
        })[0];
        const outside = screen.getByRole('button', { name: '离开轮播' });
        const video = container.querySelector('video')!;
        fireEvent.canPlay(video);
        fireEvent.mouseEnter(region);
        act(() => playLink.focus());

        if (remainingInteraction === 'focus') {
          fireEvent.mouseLeave(region);
        } else {
          act(() => outside.focus());
        }
        fireEvent.ended(video);
        expect(
          screen.getByRole('heading', { name: '热门电影一' }),
        ).toBeVisible();
        act(() => jest.advanceTimersByTime(5_000));
        expect(
          screen.getByRole('heading', { name: '热门电影一' }),
        ).toBeVisible();
        if (remainingInteraction === 'focus') {
          expect(playLink).toHaveFocus();
          act(() => outside.focus());
        } else {
          fireEvent.mouseLeave(region);
        }
        act(() => jest.advanceTimersByTime(5_000));
        expect(
          screen.getByRole('heading', { name: '热门电影二' }),
        ).toBeVisible();
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('promotes slides with trailer video to the front once info arrives', async () => {
    const trailerClient = jest.requireMock('@/lib/douban-trailer.client') as {
      __trailerStore: Map<number, string | null>;
    };
    trailerClient.__trailerStore.clear();

    render(
      <HeroCarousel
        continueItems={[
          {
            key: 'srcA+idA',
            title: '无预告剧',
            poster: 'https://img/a.jpg',
            doubanId: 200,
            href: '/play?source=srcA&id=idA',
          },
          {
            key: 'srcB+idB',
            title: '有预告剧',
            poster: 'https://img/b.jpg',
            doubanId: 100,
            href: '/play?source=srcB&id=idB',
          },
          {
            key: 'srcC+idC',
            title: '无预告电影',
            poster: 'https://img/c.jpg',
            doubanId: 300,
            href: '/play?source=srcC&id=idC',
          },
        ]}
        movies={[]}
      />,
    );

    // 播放链接顺序：缩略图卡片按帧序渲染，与轮播帧序一致
    // 初始顺序：无预告剧在前
    expect(thumbLabels()[0]).toBe('播放 无预告剧');

    // 预告片信息到达后：有预告的帧排到最前，其余保持原相对顺序
    await waitFor(() => {
      expect(thumbLabels()[0]).toBe('播放 有预告剧');
    });
    expect(thumbLabels()[1]).toBe('播放 无预告剧');
    expect(thumbLabels()[2]).toBe('播放 无预告电影');

    // 尚未交互（activeKey 为空）时跟随优先级：重排后首帧即有预告剧
    expect(
      screen.getByRole('heading', { name: '有预告剧' }),
    ).toBeInTheDocument();
  });

  it('keeps continue items ahead of recommended slides even when recommended slide has a trailer', async () => {
    const trailerClient = jest.requireMock('@/lib/douban-trailer.client') as {
      __trailerStore: Map<number, string | null>;
    };
    trailerClient.__trailerStore.clear();

    render(
      <HeroCarousel
        continueItems={[
          {
            key: 'srcA+idA',
            title: '正在追的剧',
            poster: 'https://img/a.jpg',
            href: '/play?source=srcA&id=idA',
          },
        ]}
        recommendedItems={[
          {
            key: 'rec-no-trailer',
            title: '无预告综艺',
            poster: 'https://img/b.jpg',
            doubanId: 200,
            badgeLabel: '综艺',
            href: '/play?title=b',
          },
          {
            key: 'rec-with-trailer',
            title: '有预告热剧',
            poster: 'https://img/c.jpg',
            doubanId: 100,
            badgeLabel: '剧集',
            href: '/play?title=c',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(thumbLabels()[1]).toBe('播放 有预告热剧');
    });
    // 继续观看始终排在第 1 位，不被带预告片的推荐帧反超；推荐帧内部有预告者优先
    expect(thumbLabels()).toEqual([
      '播放 正在追的剧',
      '播放 有预告热剧',
      '播放 无预告综艺',
    ]);
  });

  it('defers both TMDB hero and trailer requests while deferEnrich is true and passes AbortSignal', async () => {
    const trailerClient = jest.requireMock('@/lib/douban-trailer.client') as {
      __trailerStore: Map<number, string | null>;
    };
    trailerClient.__trailerStore.clear();

    const { rerender } = render(
      <HeroCarousel
        deferEnrich
        recommendedItems={[
          {
            key: 'tv-100',
            title: '延迟增强热剧',
            poster: 'https://img/tv100.jpg',
            doubanId: 100,
            badgeLabel: '剧集',
            href: '/play?title=tv100',
          },
        ]}
      />,
    );

    await Promise.resolve();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(trailerClient.__trailerStore.size).toBe(0);

    rerender(
      <HeroCarousel
        deferEnrich={false}
        recommendedItems={[
          {
            key: 'tv-100',
            title: '延迟增强热剧',
            poster: 'https://img/tv100.jpg',
            doubanId: 100,
            badgeLabel: '剧集',
            href: '/play?title=tv100',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
    const fetchOptions = (global.fetch as jest.Mock).mock.calls[0]?.[1] as
      | RequestInit
      | undefined;
    expect(fetchOptions?.signal).toBeInstanceOf(AbortSignal);
    await waitFor(() => {
      expect(trailerClient.__trailerStore.get(100)).toBe(
        '/api/douban/trailer/video?id=100',
      );
    });
  });

  it('places custom banners first in configured order ahead of continue/recommended items and deduplicates titles', async () => {
    const trailerClient = jest.requireMock('@/lib/douban-trailer.client') as {
      __trailerStore: Map<number, string | null>;
    };
    trailerClient.__trailerStore.clear();

    render(
      <HeroCarousel
        customItems={[
          {
            id: 'c1',
            title: '站长置顶一',
            backdrop: 'https://img/custom1-wide.jpg',
            badgeLabel: '强推',
            year: '2026',
            overview: '站长手动配置的推荐语',
          },
          {
            id: 'c2',
            title: '站长置顶二',
            href: 'https://example.com/special',
          },
        ]}
        continueItems={[
          {
            key: 'srcA+idA',
            title: '正在追的剧',
            poster: 'https://img/a.jpg',
            doubanId: 100,
            href: '/play?source=srcA&id=idA',
          },
          {
            key: 'srcDup+idDup',
            title: '站长置顶一',
            poster: 'https://img/dup.jpg',
            href: '/play?source=srcDup&id=idDup',
          },
        ]}
        recommendedItems={[
          {
            key: 'rec-1',
            title: '热门剧集推荐',
            poster: 'https://img/rec1.jpg',
            doubanId: 100,
            badgeLabel: '剧集',
            href: '/play?title=rec1',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(trailerClient.__trailerStore.get(100)).toBe(
        '/api/douban/trailer/video?id=100',
      );
    });

    // 自定义 Banner 严格排在最前且保持配置顺序，不被带预告片的继续观看/推荐反超，同时同名继续观看被去重
    expect(thumbLabels()).toEqual([
      '播放 站长置顶一',
      '播放 站长置顶二',
      '播放 正在追的剧',
      '播放 热门剧集推荐',
    ]);
    expect(
      screen.getByRole('heading', { name: '站长置顶一' }),
    ).toBeInTheDocument();
    expect(screen.getByText('强推')).toBeInTheDocument();
    expect(screen.getByText('站长手动配置的推荐语')).toBeInTheDocument();

    // 外部自定义链接以新标签页打开
    const extThumb = screen.getByRole('link', { name: '播放 站长置顶二' });
    expect(extThumb).toHaveAttribute('href', 'https://example.com/special');
    expect(extThumb).toHaveAttribute('target', '_blank');
  });
});
