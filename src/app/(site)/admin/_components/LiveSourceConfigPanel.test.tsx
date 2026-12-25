import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import type { AdminConfig } from '@/lib/admin.types';

import LiveSourceConfigPanel from './LiveSourceConfigPanel';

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
    LiveConfig: [
      {
        name: '测试直播源',
        key: 'live-1',
        url: 'https://live.example/list.m3u',
        from: 'custom',
      },
    ],
    CustomCategories: [],
  } as unknown as AdminConfig;
}

describe('LiveSourceConfigPanel', () => {
  beforeEach(() => {
    global.fetch = jest.fn() as jest.Mock;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('does not overwrite user proxy edits when initial GET resolves late', async () => {
    const initialGet = createDeferred<{
      ok: boolean;
      json: () => Promise<unknown>;
    }>();
    (global.fetch as jest.Mock).mockReturnValueOnce(initialGet.promise);

    render(
      <LiveSourceConfigPanel
        config={makeConfig()}
        refreshConfig={jest.fn(async () => undefined)}
      />,
    );

    const proxyInput = screen.getByPlaceholderText(
      /代理地址/,
    ) as HTMLInputElement;
    fireEvent.change(proxyInput, {
      target: { value: 'https://user-input.example/seg' },
    });

    await act(async () => {
      initialGet.resolve({
        ok: true,
        json: async () => ({
          baseUrl: 'https://stale-env.example/seg',
          token: 'stale-token',
        }),
      });
    });

    expect(proxyInput.value).toBe('https://user-input.example/seg');
  });

  test('trims edited fields and exits edit mode when deleting the edited source', async () => {
    const fetchMock = global.fetch as jest.Mock;
    fetchMock
      // 初始 GET /api/admin/live
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ baseUrl: '', token: '' }),
      })
      // POST edit
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      // POST delete
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    render(
      <LiveSourceConfigPanel
        config={makeConfig()}
        refreshConfig={jest.fn(async () => undefined)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    const nameInput = screen.getByPlaceholderText('名称') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: '  新直播源  ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/live',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            action: 'edit',
            name: '新直播源',
            key: 'live-1',
            url: 'https://live.example/list.m3u',
            ua: '',
            epg: '',
            direct: false,
          }),
        }),
      );
    });

    // 重新打开编辑，然后直接删除该源：编辑表单应自动关闭
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    expect(screen.getByText(/编辑直播源/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    await waitFor(() => {
      expect(screen.queryByText(/编辑直播源/)).not.toBeInTheDocument();
    });
  });
});
