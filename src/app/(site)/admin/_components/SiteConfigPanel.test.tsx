import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { AdminConfig } from '@/lib/admin.types';

import SiteConfigPanel from './SiteConfigPanel';

function makeConfig(): AdminConfig {
  return {
    SiteConfig: {
      SiteName: 'MyTV',
      Announcement: '',
      SearchDownstreamMaxPage: 2,
      SiteInterfaceCacheTime: 3600,
      DoubanProxyType: 'direct',
      DoubanProxy: '',
      DoubanImageProxyType: 'direct',
      DoubanImageProxy: '',
      DisableYellowFilter: false,
      FluidSearch: true,
      TMDBApiKey: '',
      TMDBLanguage: 'zh-CN',
      EnableTMDBActorSearch: false,
    },
    UserConfig: { AllowRegister: false, Users: [] },
    SourceConfig: [],
    LiveConfig: [],
    CustomCategories: [],
  } as unknown as AdminConfig;
}

describe('SiteConfigPanel', () => {
  beforeEach(() => {
    global.fetch = jest.fn() as jest.Mock;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('reveals custom proxy input when selecting custom option and closes on Escape', () => {
    render(
      <SiteConfigPanel
        config={makeConfig()}
        refreshConfig={jest.fn(async () => undefined)}
      />,
    );

    const dropdownBtn = screen.getByRole('button', {
      name: '直连（服务器直接请求豆瓣）',
    });
    fireEvent.click(dropdownBtn);
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.click(dropdownBtn);
    fireEvent.click(screen.getByRole('option', { name: '自定义代理' }));
    expect(
      screen.getByPlaceholderText('例如: https://proxy.example.com/fetch?url='),
    ).toBeInTheDocument();
  });

  test('shows error modal without throwing unhandled rejection when save fails', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: '数据库异常' }),
    });

    render(
      <SiteConfigPanel
        config={makeConfig()}
        refreshConfig={jest.fn(async () => undefined)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(screen.getByText('数据库异常')).toBeInTheDocument();
    });
  });
});
