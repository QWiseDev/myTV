import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import type { DeploymentView } from '@/lib/deployment';
import { ping } from '@/lib/site-lines';

import DeploymentPanel from './DeploymentPanel';

jest.mock('@/lib/site-lines', () => ({
  linesChanged: 'lines-changed',
  ping: jest.fn(),
}));

const mockPing = ping as jest.MockedFunction<typeof ping>;

function makeDeploymentView(): DeploymentView {
  return {
    current: 'node-a',
    nodes: {
      'node-a': { mode: 'full', storage: 'redis', seen: 1000 },
    },
    snapshots: {},
    errors: {},
    tasks: {},
    config: {
      version: 1,
      active: '',
      standby: '',
      executor: 'node-a',
      intervalMinutes: 30,
      lines: [
        {
          id: 'line-1',
          name: '主线路',
          url: 'https://line1.example',
          priority: 1,
          enabled: false,
          node: 'node-a',
          probe: true,
          automatic: true,
          verified: false,
        },
      ],
      pool: [],
      proxies: [],
      routing: {
        auto: false,
        strategy: 'speed',
        samples: 3,
        timeout: 3000,
        validMinutes: 30,
        fasterMs: 100,
        fasterPercent: 15,
        cooldownMinutes: 10,
      },
      global: {},
      overrides: {},
    },
  } as unknown as DeploymentView;
}

describe('DeploymentPanel', () => {
  beforeEach(() => {
    global.fetch = jest.fn() as jest.Mock;
    mockPing.mockReset();
    document.querySelectorAll('iframe').forEach((el) => el.remove());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('displays HTTP error message gracefully when response body is not JSON', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });

    render(<DeploymentPanel />);

    expect(await screen.findByText(/操作失败: 502/)).toBeInTheDocument();
  });

  test('aborts in-flight verifySiteLine and cleans up iframe on unmount', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => makeDeploymentView(),
    });
    mockPing.mockResolvedValueOnce(25);

    const { unmount } = render(<DeploymentPanel />);

    const verifyBtn = await screen.findByRole('button', { name: '验证并启用' });
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(document.querySelectorAll('iframe')).toHaveLength(1);
    });

    act(() => {
      unmount();
    });

    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });
});
