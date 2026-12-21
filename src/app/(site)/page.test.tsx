import { generateAuthCookie } from '@/lib/auth';
import { SessionRevokedError, UserBannedError } from '@/lib/user-access';

const mockHeaders = jest.fn();
const mockGetServerInitialHomeData = jest.fn();
const mockGetServerInitialPlaybackData = jest.fn();
const mockGetServerInitialGuestHomeData = jest.fn();
const mockGetEnabledHeroBanners = jest.fn();
const mockResolveUserAccess = jest.fn();
const mockIsGuestModeEnabled = jest.fn();
const mockRedirect = jest.fn();

jest.mock('next/headers', () => ({
  headers: () => mockHeaders(),
}));

// page.tsx 调用 redirect() 停止渲染；真实现依赖请求作用域，测试里以可断言的抛错替代
jest.mock('next/navigation', () => ({
  redirect: (...args: unknown[]) => mockRedirect(...args),
}));

// 访客访问开关是 guest-access.server 的唯一 guest-source 依赖，mock 掉避免拉起真实 db 链
jest.mock('@/lib/guest-source', () => ({
  isGuestModeEnabled: (...args: unknown[]) => mockIsGuestModeEnabled(...args),
}));

jest.mock('@/lib/home-data.server', () => ({
  getServerInitialHomeData: (...args: unknown[]) =>
    mockGetServerInitialHomeData(...args),
  getServerInitialPlaybackData: (...args: unknown[]) =>
    mockGetServerInitialPlaybackData(...args),
}));

jest.mock('@/lib/home-data-cached.server', () => ({
  getCachedServerInitialHomeData: (...args: unknown[]) =>
    mockGetServerInitialHomeData(...args),
}));

jest.mock('@/lib/guest-home.server', () => ({
  getServerInitialGuestHomeData: (...args: unknown[]) =>
    mockGetServerInitialGuestHomeData(...args),
}));

jest.mock('@/lib/hero-banner.server', () => ({
  getEnabledHeroBanners: (...args: unknown[]) =>
    mockGetEnabledHeroBanners(...args),
}));

jest.mock('@/lib/user-access', () => {
  class UserNotFoundError extends Error {}
  class UserBannedError extends Error {}
  class SessionRevokedError extends Error {}
  return {
    UserNotFoundError,
    UserBannedError,
    SessionRevokedError,
    resolveUserAccess: (...args: unknown[]) => mockResolveUserAccess(...args),
  };
});

jest.mock('@/components/HomeClient', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@/components/GuestHome', () => ({
  __esModule: true,
  default: () => null,
}));

const initialHomeData = {
  hotMovies: [
    {
      id: '1',
      title: '测试影片',
      poster: '',
      rate: '',
      year: '2026',
    },
  ],
  hotTvShows: [],
  hotVarietyShows: [],
  bangumiCalendarData: [],
};

const initialPlaybackData = {
  playRecordsPage: {
    records: {},
    pageSize: 12,
    nextCursor: null,
    hasMore: false,
    total: 0,
  },
  watchingUpdates: null,
};

const emptyHomeData = {
  hotMovies: [],
  hotTvShows: [],
  hotVarietyShows: [],
  bangumiCalendarData: [],
};

// 构造真签名 HMAC 登录 cookie 头
const createSignedLoginCookieHeader = async () => {
  const cookieValue = await generateAuthCookie('alice', 'user');
  return `user_auth=${cookieValue}`;
};

// 构造被篡改/伪造签名的 cookie 头
const tamperedLoginCookieHeader = () =>
  `user_auth=${encodeURIComponent(
    JSON.stringify({
      username: 'alice',
      signature: 'abc',
      timestamp: Date.now(),
    }),
  )}`;

const getRenderedComponents = async () => {
  const Home = (await import('./page')).default;
  const suspenseElement = Home();
  const inner = suspenseElement.props.children as React.ReactElement;
  return await (
    inner.type as () => Promise<React.ReactElement<Record<string, unknown>>>
  )();
};

describe('Home page initial data', () => {
  let GuestHome: typeof import('@/components/GuestHome').default;
  let HomeClient: typeof import('@/components/HomeClient').default;

  const previousPassword = process.env.PASSWORD;

  beforeAll(async () => {
    process.env.PASSWORD = 'test-password';
    GuestHome = (await import('@/components/GuestHome')).default;
    HomeClient = (await import('@/components/HomeClient')).default;
  });

  afterAll(() => {
    if (previousPassword === undefined) {
      delete process.env.PASSWORD;
    } else {
      process.env.PASSWORD = previousPassword;
    }
  });

  beforeEach(() => {
    mockHeaders.mockReset();
    mockGetServerInitialHomeData.mockReset();
    mockGetServerInitialPlaybackData
      .mockReset()
      .mockResolvedValue(initialPlaybackData);
    mockGetServerInitialGuestHomeData.mockReset().mockResolvedValue(undefined);
    mockGetEnabledHeroBanners.mockReset().mockResolvedValue([]);
    mockResolveUserAccess.mockReset().mockResolvedValue({ role: 'user' });
    mockIsGuestModeEnabled.mockReset().mockResolvedValue(true);
    mockRedirect.mockReset().mockImplementation((url: string) => {
      throw new Error(`NEXT_REDIRECT: ${url}`);
    });
  });

  it('renders GuestHome with SSR preloaded guest data for requests without a cookie', async () => {
    const guestInitialData = {
      source: {
        key: 'iqiyizyapi.com',
        name: '爱奇艺',
        api: 'https://iqiyizyapi.com/api.php/provide/vod/',
      },
      categories: [{ type_id: 1, type_name: '电影' }],
      initialCategory: 1,
      initialList: {
        items: [
          {
            id: 'g1',
            title: '访客预加载影片',
            poster: '',
            year: '2026',
            type_name: '电影',
            remarks: 'HD',
          },
        ],
        meta: { page: 1, pagecount: 1, total: 1, limit: 20 },
      },
    };
    mockHeaders.mockReturnValue({ get: () => null });
    mockGetServerInitialGuestHomeData.mockResolvedValueOnce(guestInitialData);

    const element = await getRenderedComponents();

    expect(mockGetServerInitialHomeData).not.toHaveBeenCalled();
    expect(mockGetServerInitialPlaybackData).not.toHaveBeenCalled();
    expect(mockGetServerInitialGuestHomeData).toHaveBeenCalledTimes(1);
    expect(element.type).toBe(GuestHome);
    expect(element.props.initialData).toEqual(guestInitialData);
  });

  it('renders GuestHome when the cookie has no username/signature', async () => {
    mockHeaders.mockReturnValue({ get: () => 'user_auth=%7B%7D' });

    const element = await getRenderedComponents();

    expect(mockGetServerInitialHomeData).not.toHaveBeenCalled();
    expect(mockGetServerInitialGuestHomeData).toHaveBeenCalledTimes(1);
    expect(element.type).toBe(GuestHome);
  });

  it('falls back to undefined initialData when guest server preloading fails', async () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    mockHeaders.mockReturnValue({ get: () => null });
    mockGetServerInitialGuestHomeData.mockRejectedValueOnce(
      new Error('guest cache failed'),
    );

    try {
      const element = await getRenderedComponents();

      expect(element.type).toBe(GuestHome);
      expect(element.props.initialData).toBeUndefined();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('renders GuestHome when the cookie signature is invalid or forged', async () => {
    mockHeaders.mockReturnValue({ get: tamperedLoginCookieHeader });

    const element = await getRenderedComponents();

    expect(mockGetServerInitialHomeData).not.toHaveBeenCalled();
    expect(mockGetServerInitialGuestHomeData).toHaveBeenCalledTimes(1);
    expect(element.type).toBe(GuestHome);
  });

  it('renders GuestHome when user is banned or session is revoked', async () => {
    const cookieHeader = await createSignedLoginCookieHeader();
    mockHeaders.mockReturnValue({ get: () => cookieHeader });
    mockResolveUserAccess.mockRejectedValueOnce(new UserBannedError());

    const bannedElement = await getRenderedComponents();
    expect(bannedElement.type).toBe(GuestHome);
    expect(mockGetServerInitialHomeData).not.toHaveBeenCalled();

    mockResolveUserAccess.mockRejectedValueOnce(new SessionRevokedError());
    const revokedElement = await getRenderedComponents();
    expect(revokedElement.type).toBe(GuestHome);
  });

  it('redirects to login when the user is a guest and guest access is disabled', async () => {
    mockHeaders.mockReturnValue({ get: () => null });
    mockIsGuestModeEnabled.mockResolvedValue(false);

    await expect(getRenderedComponents()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
    // 守卫在数据预取之前生效，不浪费访客首屏数据拉取
    expect(mockGetServerInitialGuestHomeData).not.toHaveBeenCalled();
    expect(mockGetServerInitialHomeData).not.toHaveBeenCalled();
  });

  it('redirects banned users to login when guest access is disabled', async () => {
    const cookieHeader = await createSignedLoginCookieHeader();
    mockHeaders.mockReturnValue({ get: () => cookieHeader });
    mockResolveUserAccess.mockRejectedValueOnce(new UserBannedError());
    mockIsGuestModeEnabled.mockResolvedValue(false);

    await expect(getRenderedComponents()).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/login');
  });

  it('preloads home data and playback data in parallel for authenticated requests', async () => {
    const cookieHeader = await createSignedLoginCookieHeader();
    const customBanners = [{ id: 'b1', title: '置顶Banner' }];
    mockHeaders.mockReturnValue({ get: () => cookieHeader });
    mockGetServerInitialHomeData.mockResolvedValue(initialHomeData);
    mockGetEnabledHeroBanners.mockResolvedValueOnce(customBanners);

    const element = await getRenderedComponents();

    expect(mockGetServerInitialHomeData).toHaveBeenCalledTimes(1);
    expect(mockGetServerInitialPlaybackData).toHaveBeenCalledWith('alice');
    expect(element.type).toBe(HomeClient);
    expect(element.props.initialHomeData).toEqual(initialHomeData);
    expect(element.props.initialPlaybackData).toEqual(initialPlaybackData);
    expect(element.props.initialCustomBanners).toEqual(customBanners);
  });

  it('falls back to empty data when server preloading fails', async () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const cookieHeader = await createSignedLoginCookieHeader();
    mockHeaders.mockReturnValue({ get: () => cookieHeader });
    mockGetServerInitialHomeData.mockRejectedValue(new Error('cache failed'));
    mockGetServerInitialPlaybackData.mockRejectedValue(
      new Error('playback failed'),
    );

    try {
      const element = await getRenderedComponents();

      expect(element.type).toBe(HomeClient);
      expect(element.props.initialHomeData).toEqual(emptyHomeData);
      expect(element.props.initialPlaybackData).toEqual({
        playRecordsPage: null,
        watchingUpdates: null,
      });
    } finally {
      consoleError.mockRestore();
    }
  });
});

export {};
