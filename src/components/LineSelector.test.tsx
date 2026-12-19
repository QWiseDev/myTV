import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { initialDeployment } from '@/lib/deployment';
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
  mode: i === 2 ? 'lite' : 'full',
}));
const originalFetch = global.fetch;
const marker = document.createElement('script');
let calls = 0;
beforeEach(() => {
  calls = 0;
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
  global.fetch = originalFetch;
  marker.remove();
  localStorage.clear();
  jest.restoreAllMocks();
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
  expect(calls).toBe(9);
  fireEvent.click(within(menu).getByRole('button', { name: '重新测速' }));
  await waitFor(() => expect(calls).toBe(18));
  fireEvent.click(within(menu).getByRole('button', { name: /优选 当前/ }));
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
  ['默认开启', initialDeployment.routing, 1],
  ['站长关闭', { ...initialDeployment.routing, auto: false }, 0],
] as const)('自动切站%s时按配置处理更快的线路', async (_, routing, prompts) => {
  const values = [300, 80, 150].map((ms) => ({
    ms,
    success: 3,
    attempts: 3,
    failures: 0,
    at: Date.now(),
  }));
  localStorage.setItem('mytv:latency', JSON.stringify({ version: 1, values }));
  jest.mocked(global.fetch).mockResolvedValueOnce({
    ok: true,
    json: async () => ({ version: 1, lines, routing }),
  } as Response);
  jest
    .mocked(getAuthInfoFromBrowserCookie)
    .mockReturnValue({ username: 'user' });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  render(<LineSelector />);
  fireEvent.click(await screen.findByRole('button', { name: '访问线路' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '重新测速' })).toBeEnabled(),
  );
  expect(confirm).toHaveBeenCalledTimes(prompts);
  expect(calls).toBe(prompts);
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
  fireEvent.click(screen.getByRole('button', { name: /备用/ }));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(localStorage.getItem('mytv:line')).toBe('0');
});
