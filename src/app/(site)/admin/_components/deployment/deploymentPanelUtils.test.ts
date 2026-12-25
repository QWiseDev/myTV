import type { Routing, SiteLine } from '@/lib/deployment';
import { ping } from '@/lib/site-lines';

import {
  buildPolicyOverrides,
  buildRoutingConfig,
  verifySiteLine,
} from './deploymentPanelUtils';

jest.mock('@/lib/site-lines', () => ({
  ping: jest.fn(),
}));

const mockPing = ping as jest.MockedFunction<typeof ping>;

describe('deploymentPanelUtils', () => {
  beforeEach(() => {
    mockPing.mockReset();
    document.querySelectorAll('iframe').forEach((el) => el.remove());
  });

  test('buildPolicyOverrides converts units and boolean selects', () => {
    const form = new FormData();
    form.set('cache', 'pool');
    form.set('concurrency', '6');
    form.set('allow-image', 'on');
    form.set('allow-tmdb', 'off');
    form.set('image', '2');

    const policy = buildPolicyOverrides(form, 60);
    expect(policy.cache).toBe('pool');
    expect(policy.concurrency).toBe(6);
    expect(policy.allow?.image).toBe(true);
    expect(policy.ttl?.image).toBe(120);
  });

  test('buildRoutingConfig parses auto checkbox, strategy, and numeric fields', () => {
    const base: Routing = {
      auto: false,
      strategy: 'speed',
      samples: 3,
      timeout: 3000,
      validMinutes: 30,
      fasterMs: 100,
      fasterPercent: 15,
      cooldownMinutes: 10,
    };
    const form = new FormData();
    form.set('auto', 'on');
    form.set('strategy', 'docker');
    form.set('samples', '5');
    form.set('timeout', '4000');
    form.set('validMinutes', '60');
    form.set('fasterMs', '200');
    form.set('fasterPercent', '20');
    form.set('cooldownMinutes', '15');

    expect(buildRoutingConfig(base, form)).toEqual({
      auto: true,
      strategy: 'docker',
      samples: 5,
      timeout: 4000,
      validMinutes: 60,
      fasterMs: 200,
      fasterPercent: 20,
      cooldownMinutes: 15,
    });
  });

  test('verifySiteLine removes hidden iframe and rejects immediately on abort', async () => {
    mockPing.mockResolvedValueOnce(42);
    const line: SiteLine = {
      id: 'line-1',
      name: '线路1',
      url: 'https://line1.example',
      priority: 1,
      enabled: false,
      node: 'node-a',
      probe: true,
      automatic: true,
      verified: false,
    };
    const controller = new AbortController();
    const promise = verifySiteLine(line, controller.signal);

    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelectorAll('iframe')).toHaveLength(1);

    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });
});
