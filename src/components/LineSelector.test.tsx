import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { initialDeployment } from '@/lib/deployment';
import {
  buildLineProbeScript,
  EARLY_LINE_PROBE_KEY,
} from '@/lib/line-probe-bootstrap';
import { linesChanged } from '@/lib/site-lines';

import LineSelector from './LineSelector';
jest.mock('@/lib/auth', () => ({ getAuthInfoFromBrowserCookie: jest.fn() }));
const lines = [
  location.origin,
  'https://jp.example.com',
  'https://v.example.com',
].map((url, i) => ({
  id: String(i),
  name: ['优选', '直连', '备用'][i],
  url,
  node: i === 2 ? 'lite' : 'docker',
  probe: true,
  automatic: true,
  verified: true,
  enabled: true,
  priority: i,
  mode: i === 2 ? ('lite' as const) : ('full' as const),
}));
const originalFetch = global.fetch;
const marker = document.createElement('script');
let calls = 0;
beforeEach(() => {
  calls = 0;
  jest.mocked(getAuthInfoFromBrowserCookie).mockReturnValue(null);
  localStorage.clear();
  marker.dataset.multiNode = 'true';
  document.head.appendChild(marker);
  global.fetch = jest.fn(async (input) => {
    const url = String(input);
    const line = lines.find((item) => url === item.url + '/api/ping');
    if (line) calls++;
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () =>
        line
          ? { ok: true, nodeId: line.node }
          : { version: 1, lines, routing: initialDeployment.routing },
    } as unknown as Response;
  });
});
afterEach(() => {
  delete window[EARLY_LINE_PROBE_KEY];
  global.fetch = originalFetch;
  marker.remove();
  localStorage.clear();
  jest.restoreAllMocks();
  jest.useRealTimers();
  history.replaceState(null, '', '/');
});
test('下拉框按域名展示延迟，重测绕过缓存，固定当前站后可恢复智能选择', async () => {
  const ui = render(<LineSelector />);
  const toggle = await screen.findByRole('button', { name: '访问线路' });
  fireEvent.click(toggle);
  const menu = screen.getByRole('region', { name: '切换访问线路' });
  await waitFor(() =>
    expect(within(menu).getAllByText(/^[0-9]+ ms$/)).toHaveLength(3),
  );
  expect(toggle).toHaveTextContent('站点1');
  expect(within(menu).getByText('jp.example.com')).toBeInTheDocument();
  expect(
    within(menu).getByRole('button', { name: /站点2 jp.example.com/ }),
  ).toBeEnabled();
  expect(menu).not.toHaveTextContent(/docker|lite|优选|直连|备用|3\/3/);
  expect(calls).toBe(9);
  fireEvent.click(within(menu).getByRole('button', { name: '重新测速' }));
  await waitFor(() => expect(calls).toBe(18));
  fireEvent.click(within(menu).getByRole('button', { name: /站点1 当前/ }));
  await waitFor(() => expect(localStorage.getItem('mytv:line')).toBe('0'));
  ui.unmount();
  render(<LineSelector />);
  fireEvent.click(await screen.findByRole('button', { name: '访问线路' }));
  expect(await screen.findByText('已固定')).toBeInTheDocument();
  expect(calls).toBe(18);
  fireEvent.click(screen.getByRole('button', { name: '智能选择' }));
  await waitFor(() => expect(calls).toBe(27));
  expect(localStorage.getItem('mytv:line')).toBe('');
});
test('后台首次发布线路后立即显示，停用后移除旧偏好', async () => {
  const empty = {
    ok: true,
    json: async () => ({
      version: 2,
      lines: [],
      routing: initialDeployment.routing,
    }),
  } as Response;
  jest.mocked(global.fetch).mockResolvedValueOnce(empty);
  render(<LineSelector />);
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('button', { name: '访问线路' })).toBeNull();
  fireEvent(window, new Event(linesChanged));
  expect(
    await screen.findByRole('button', { name: '访问线路' }),
  ).toBeInTheDocument();
  await waitFor(() => expect(calls).toBe(9));
  localStorage.setItem('mytv:line', '0');
  jest.mocked(global.fetch).mockResolvedValueOnce(empty);
  fireEvent(window, new Event(linesChanged));
  await waitFor(() => expect(localStorage.getItem('mytv:line')).toBe(''));
  expect(screen.queryByRole('button', { name: '访问线路' })).toBeNull();
});
test.each([
  ['访客默认开启', '/', false, '', initialDeployment.routing, 1],
  [
    '站长关闭',
    '/',
    false,
    '',
    { ...initialDeployment.routing, auto: false },
    0,
  ],
  ['已登录', '/', true, '', initialDeployment.routing, 0],
  ['登录后已有固定线路', '/', true, '1', initialDeployment.routing, 0],
  ['正在播放', '/play', false, '', initialDeployment.routing, 0],
] as const)(
  '%s时按配置处理更快的线路',
  async (_, path, loggedIn, pinned, routing, probes) => {
    history.replaceState(null, '', path);
    const values = [300, 80, 150].map((ms) => ({
      ms,
      success: 3,
      attempts: 3,
      failures: 0,
      at: Date.now(),
    }));
    localStorage.setItem(
      'mytv:latency',
      JSON.stringify({ version: 1, values }),
    );
    jest.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ version: 1, lines, routing }),
    } as Response);
    if (loggedIn) {
      localStorage.setItem('mytv:line', pinned);
      jest
        .mocked(getAuthInfoFromBrowserCookie)
        .mockReturnValue({ username: 'user' });
    }
    // 模拟目标复测时用户刚完成登录，避免跳转到其他域名。
    const fetchLine = global.fetch;
    global.fetch = jest.fn(async (input, init) => {
      if (String(input).endsWith('/api/ping')) {
        jest
          .mocked(getAuthInfoFromBrowserCookie)
          .mockReturnValue({ username: 'user' });
      }
      return fetchLine(input, init);
    });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    render(<LineSelector />);
    fireEvent.click(await screen.findByRole('button', { name: '访问线路' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '重新测速' })).toBeEnabled(),
    );
    expect(calls).toBe(probes);
    expect(confirm).not.toHaveBeenCalled();
  },
);
test('播放页仅手动测速，缓存过期、切回标签页和网络恢复都不重测', async () => {
  jest.useFakeTimers();
  history.replaceState(null, '', '/play?id=1');
  render(<LineSelector />);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1);
  });
  fireEvent.click(screen.getByRole('button', { name: '访问线路' }));
  expect(calls).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: '重新测速' }));
  await waitFor(() => expect(calls).toBe(9));
  history.replaceState(null, '', '/');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(31 * 60000);
  });
  fireEvent(document, new Event('visibilitychange'));
  fireEvent(window, new Event('online'));
  expect(global.fetch).toHaveBeenCalledTimes(11);
});
test('抵达后清除标记，登录用户拒绝跨站时保留偏好', async () => {
  history.replaceState(null, '', '/?tv_line=0&tv_fixed=1');
  jest
    .mocked(getAuthInfoFromBrowserCookie)
    .mockReturnValue({ username: 'user' });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  render(<LineSelector />);
  fireEvent.click(await screen.findByRole('button', { name: '访问线路' }));
  expect(location.search).toBe('');
  fireEvent.click(screen.getByRole('button', { name: /站点3/ }));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('站点3'));
  expect(localStorage.getItem('mytv:line')).toBe('0');
});
test('水合时直接接管首包测速结果，不重复请求 /api/lines 或 /api/ping', async () => {
  const script = buildLineProbeScript({
    version: 1,
    lines,
    routing: { ...initialDeployment.routing, auto: false },
  });
  new Function(script)();
  await window[EARLY_LINE_PROBE_KEY]?.done;
  expect(calls).toBe(9);
  expect(global.fetch).toHaveBeenCalledTimes(9);

  render(<LineSelector />);
  const toggle = await screen.findByRole('button', { name: '访问线路' });
  fireEvent.click(toggle);
  const menu = screen.getByRole('region', { name: '切换访问线路' });
  expect(within(menu).getAllByText(/^[0-9]+ ms$/)).toHaveLength(3);
  expect(calls).toBe(9);
  expect(global.fetch).toHaveBeenCalledTimes(9);

  fireEvent.click(within(menu).getByRole('button', { name: '重新测速' }));
  await waitFor(() => expect(calls).toBe(18));
});
