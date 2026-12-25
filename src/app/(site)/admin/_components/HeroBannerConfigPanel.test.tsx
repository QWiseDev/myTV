import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import type { AdminConfig } from '@/lib/admin.types';

import HeroBannerConfigPanel from './HeroBannerConfigPanel';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeConfig(): AdminConfig {
  return {
    SiteConfig: {
      SiteName: 'Test',
      Announcement: '',
      SearchDownstreamMaxPage: 1,
      SiteInterfaceCacheTime: 7200,
      DoubanProxyType: 'direct',
      DoubanProxy: '',
      DoubanImageProxyType: 'direct',
      DoubanImageProxy: '',
      DisableYellowFilter: false,
      FluidSearch: true,
    },
    UserConfig: { AllowRegister: false, Users: [] },
    SourceConfig: [],
    LiveConfig: [],
    CustomCategories: [],
    HeroBannerConfig: [
      { id: 'b1', title: '影片A', year: '2025' },
      { id: 'b2', title: '影片B', year: '2026' },
    ],
  } as unknown as AdminConfig;
}

describe('HeroBannerConfigPanel', () => {
  beforeEach(() => {
    global.fetch = jest.fn() as jest.Mock;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('switching edited banner aborts stale backdrop fetch and prevents cross-write', async () => {
    const heroADeferred = createDeferred<{
      ok: boolean;
      json: () => Promise<unknown>;
    }>();
    const fetchMock = global.fetch as jest.Mock;
    fetchMock.mockReturnValueOnce(heroADeferred.promise);

    render(
      <HeroBannerConfigPanel
        config={makeConfig()}
        refreshConfig={jest.fn(async () => undefined)}
      />,
    );

    const editButtons = screen.getAllByRole('button', { name: '编辑' });
    fireEvent.click(editButtons[0]);
    fireEvent.click(screen.getByRole('button', { name: '按片名自动获取横图' }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstSignal = fetchMock.mock.calls[0][1]?.signal as AbortSignal;
    expect(firstSignal.aborted).toBe(false);

    // 切换到影片B编辑，旧请求应当被中止
    fireEvent.click(editButtons[1]);
    expect(firstSignal.aborted).toBe(true);

    // 即使旧请求随后 resolve，也不得污染影片B的横图或简介
    await act(async () => {
      heroADeferred.resolve({
        ok: true,
        json: async () => ({
          info: {
            影片A: { backdrop: 'https://stale/a.jpg', overview: 'A的简介' },
          },
        }),
      });
    });

    const backdropInput = screen.getByPlaceholderText(
      'https://... 或留空自动匹配',
    ) as HTMLInputElement;
    expect(backdropInput.value).toBe('');
    expect(
      (
        screen.getByPlaceholderText(
          '展示在 Banner 标题下方的简短推荐语或剧情简介',
        ) as HTMLTextAreaElement
      ).value,
    ).toBe('');
  });

  test('closing form cancels pending quick search so stale candidates never appear', async () => {
    const searchDeferred = createDeferred<{
      ok: boolean;
      json: () => Promise<unknown>;
    }>();
    const fetchMock = global.fetch as jest.Mock;
    fetchMock.mockReturnValueOnce(searchDeferred.promise);

    render(
      <HeroBannerConfigPanel
        config={makeConfig()}
        refreshConfig={jest.fn(async () => undefined)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '添加 Banner' }));
    fireEvent.change(
      screen.getByPlaceholderText('输入片名搜索站内影片，如：庆余年、狂飙...'),
      { target: { value: '狂飙' } },
    );
    fireEvent.click(screen.getByRole('button', { name: '搜片' }));

    const signal = fetchMock.mock.calls[0][1]?.signal as AbortSignal;
    fireEvent.click(screen.getByRole('button', { name: '收起表单' }));
    expect(signal.aborted).toBe(true);

    await act(async () => {
      searchDeferred.resolve({
        ok: true,
        json: async () => ({
          results: [{ title: '狂飙', year: '2023', type_name: '国产剧' }],
        }),
      });
    });

    // 重新打开表单，不得出现刚才已取消的候选结果
    fireEvent.click(screen.getByRole('button', { name: '添加 Banner' }));
    await waitFor(() => {
      expect(screen.queryByText('狂飙')).not.toBeInTheDocument();
    });
  });
});
