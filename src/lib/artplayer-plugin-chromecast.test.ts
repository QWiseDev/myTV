import artplayerPluginChromecast from '@/lib/artplayer-plugin-chromecast';

describe('Chromecast 投屏按钮', () => {
  const session = { loadMedia: jest.fn() };
  const context = {
    setOptions: jest.fn(),
    addEventListener: jest.fn(),
    requestSession: jest.fn(),
    getCurrentSession: jest.fn(),
  };

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Chrome/120.0');
    session.loadMedia.mockResolvedValue(null);
    context.requestSession.mockResolvedValue(null);
    Object.assign(window, {
      cast: {
        framework: {
          CastContext: { getInstance: () => context },
          CastContextEventType: {},
        },
      },
      chrome: {
        cast: {
          AutoJoinPolicy: {},
          ErrorCode: { CANCEL: 'cancel' },
          media: { MediaInfo: jest.fn(), LoadRequest: jest.fn() },
        },
      },
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    for (const name of ['chrome', 'cast', '__onGCastApiAvailable'])
      Reflect.deleteProperty(window, name);
  });

  async function mountButton() {
    const art = {
      controls: { add: jest.fn() },
      option: { url: 'https://cdn.test/video.m3u8' },
      notice: { show: '' },
    };
    const options = { onError: jest.fn(), onCastStart: jest.fn() };
    const plugin = await artplayerPluginChromecast(options)(art);
    return {
      click: art.controls.add.mock.calls[0][0].click,
      art,
      options,
      plugin,
    };
  }

  test.each([false, true])(
    '首次点击投送媒体，已恢复会话=%s',
    async (restored) => {
      if (!restored) context.getCurrentSession.mockReturnValueOnce(null);
      context.getCurrentSession.mockReturnValue(session);
      const { click, options, plugin } = await mountButton();
      await click();
      expect(context.requestSession).toHaveBeenCalledTimes(restored ? 0 : 1);
      expect(session.loadMedia).toHaveBeenCalledTimes(1);
      expect(options.onCastStart).toHaveBeenCalledTimes(1);
      expect(plugin.isCasting()).toBe(true);
    },
  );

  test('取消设备选择不加载媒体，也不报告连接失败', async () => {
    context.getCurrentSession.mockReturnValue(null);
    context.requestSession.mockRejectedValue('cancel');
    const { click, art, options } = await mountButton();
    await click();
    expect(session.loadMedia).not.toHaveBeenCalled();
    expect(options.onError).not.toHaveBeenCalled();
    expect(art.notice.show).toBe('');
  });

  test('设备连接失败时显示连接错误，可再次选择设备', async () => {
    context.getCurrentSession.mockReturnValue(null);
    context.requestSession.mockRejectedValueOnce('session_error');
    const { click, art, options } = await mountButton();
    await click();
    expect(options.onError).toHaveBeenCalledWith('session_error');
    expect(art.notice.show).toBe('Error connecting to cast session');
    expect(session.loadMedia).not.toHaveBeenCalled();
    context.getCurrentSession
      .mockReturnValueOnce(null)
      .mockReturnValue(session);
    await click();
    expect(context.requestSession).toHaveBeenCalledTimes(2);
    expect(session.loadMedia).toHaveBeenCalledTimes(1);
  });

  test('接收端加载失败只报告一次媒体错误', async () => {
    context.getCurrentSession.mockReturnValue(session);
    const error = new Error('media unavailable');
    session.loadMedia.mockRejectedValue(error);
    const { click, art, options } = await mountButton();
    await click();
    expect(options.onError).toHaveBeenCalledTimes(1);
    expect(options.onError).toHaveBeenCalledWith(error);
    expect(art.notice.show).toBe('Error casting media');
    expect(options.onCastStart).not.toHaveBeenCalled();
  });
});
