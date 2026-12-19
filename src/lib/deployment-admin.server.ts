import { randomUUID } from 'node:crypto';

import {
  poolClient,
  poolError,
  poolKey,
  resetPoolCooldown,
  snapshotPointers,
  verifySnapshot,
} from './cache-pool.server';
import { db } from './db';
import {
  type DeploymentView,
  type Instance,
  type NodeInfo,
  type Overrides,
  proxyLabels,
  type Routing,
  type TaskStatus,
  ttlLabels,
} from './deployment';
import {
  decryptToken,
  encryptToken,
  lineProof,
  nodeId,
  type StoredDeployment,
  validId,
} from './deployment.server';
import { resolveAndValidateRemoteUrl, safeFetch } from './url-safety';

export class InputError extends Error {}
function check(valid: unknown, reason = '无效的节点参数'): asserts valid {
  if (!valid) throw new InputError(reason);
}
function integer(value: number, min: number, max: number) {
  check(
    Number.isInteger(value) && value >= min && value <= max,
    '数值超出范围',
  );
  return value;
}
function flag(value: boolean) {
  check(typeof value === 'boolean');
  return value;
}
function label(value: string) {
  check(
    typeof value === 'string' && value.trim() && value.length <= 100,
    '名称不能为空',
  );
  return value.trim();
}
export async function normalizeOrigin(
  raw: string,
  kind: 'lines' | 'pool' | 'proxies',
) {
  check(
    typeof raw === 'string' && raw.length <= 512 && !/[?#\\\s]/.test(raw),
    '请填写 HTTPS 地址',
  );
  const url = await resolveAndValidateRemoteUrl(raw, {
    allowHttp: false,
  }).catch(() => {
    throw new InputError('需要公网 HTTPS 地址');
  });
  check(!raw.includes('@'), '地址不能含凭证');
  if (kind !== 'proxies')
    check(/^https:\/\/[^/]+\/?$/i.test(raw), '请使用站点根地址');
  if (kind === 'pool') {
    check(
      url.hostname.endsWith('.upstash.io') && !url.port,
      '需要 Upstash REST 地址',
    );
    for (const core of [
      process.env.CORE_UPSTASH_URL,
      process.env.UPSTASH_URL,
    ]) {
      if (core)
        check(new URL(core).hostname !== url.hostname, '核心库不能加入缓存池');
    }
  }
  return url.href.replace(/\/+$/, '');
}
export async function adminView(
  stored: StoredDeployment,
): Promise<DeploymentView> {
  const core = db.coreStorage();
  const [nodes, pointers, errors, tasks] = await Promise.all([
    core.readDeploymentHash<NodeInfo>('nodes'),
    snapshotPointers(),
    core.readDeploymentHash<{ reason: string }>('errors'),
    core.readDeploymentHash<TaskStatus>('tasks'),
  ]);
  const { secrets: _secrets, ...config } = stored;
  return {
    config,
    current: nodeId(),
    nodes,
    snapshots: Object.fromEntries(
      config.pool.map((p) => [p.id, pointers[poolKey(p)] ?? null]),
    ),
    errors: Object.fromEntries(
      Object.entries(errors).map(([id, entry]) => [id, entry.reason]),
    ),
    tasks,
  };
}
function validatePolicy(input: Overrides) {
  const value: Overrides = {};
  if (input.cache !== undefined) {
    check(['env', 'pool', 'redis'].includes(input.cache));
    value.cache = input.cache;
  }
  if (input.concurrency !== undefined)
    value.concurrency = integer(input.concurrency, 1, 32);
  value.ttl = Object.fromEntries(
    Object.entries(input.ttl ?? {}).map(([key, seconds]) => {
      check(Object.hasOwn(ttlLabels, key));
      return [key, integer(seconds, 0, 31536000)];
    }),
  );
  value.allow = Object.fromEntries(
    Object.entries(input.allow ?? {}).map(([key, on]) => {
      check(Object.hasOwn(proxyLabels, key));
      return [key, flag(on)];
    }),
  );
  return value;
}
function validateRouting(r: Routing): Routing {
  check(['speed', 'docker', 'priority', 'backup'].includes(r.strategy));
  return {
    auto: flag(r.auto),
    strategy: r.strategy,
    samples: integer(r.samples, 2, 9),
    timeout: integer(r.timeout, 300, 15000),
    validMinutes: integer(r.validMinutes, 1, 1440),
    cooldownMinutes: integer(r.cooldownMinutes, 0, 1440),
    fasterMs: integer(r.fasterMs, 0, 5000),
    fasterPercent: integer(r.fasterPercent, 0, 100),
  };
}
export async function testConnection(
  config: StoredDeployment,
  instance: Instance,
  kind: 'pool' | 'proxies',
) {
  try {
    if (kind === 'pool') {
      const { redis } = poolClient(config, instance);
      const testKey = 'snapshot:test:' + randomUUID();
      await redis.set(testKey, instance.id, { ex: 30 });
      if ((await redis.get(testKey)) !== instance.id)
        throw new Error('snapshot read failed');
      resetPoolCooldown(instance);
    } else {
      const response = await safeFetch(instance.url + '/health', {
        allowHttp: false,
        maxRedirects: 0,
        headers: {
          Authorization: 'Bearer ' + decryptToken(config, instance.id),
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok || !(await response.json()).ok)
        throw new Error('unauthorized');
    }
  } catch (error) {
    throw new InputError(poolError(error));
  }
}
interface Change {
  action:
    | 'save'
    | 'remove'
    | 'verify'
    | 'test'
    | 'activate'
    | 'standby'
    | 'policy'
    | 'schedule'
    | 'routing';
  kind: 'lines' | 'proxies' | 'pool';
  id: string;
  name: string;
  url: string;
  token?: string;
  proof?: string;
  enabled: boolean;
  priority: number;
  node: string;
  nodes: string[];
  probe: boolean;
  automatic: boolean;
  policy: Overrides;
  routing: Routing;
  intervalMinutes: number;
}
export async function changeDeployment(
  current: StoredDeployment,
  change: Change,
  from = '',
) {
  const config = structuredClone(current);
  const nodes = await db.coreStorage().readDeploymentHash<NodeInfo>('nodes');
  const { action, kind, id, node } = change;
  const known = (name: string) => validId(name) && Object.hasOwn(nodes, name);
  if (action === 'policy') {
    const value = validatePolicy(change.policy);
    if (node) {
      check(known(node));
      config.overrides[node] = value;
    } else config.global = value;
    return config;
  }
  if (action === 'schedule') {
    check(known(node) && nodes[node].mode === 'full', '只允许指定完整节点');
    config.executor = node;
    config.intervalMinutes = integer(change.intervalMinutes, 1, 10080);
    return config;
  }
  if (action === 'routing') {
    config.routing = validateRouting(change.routing);
    return config;
  }
  check(['pool', 'proxies', 'lines'].includes(kind));
  const list = config[kind];
  const previous = list.find((item) => item.id === id);
  check(
    previous || (!id && action === 'save' && list.length < 32),
    '找不到实例或已达到数量上限',
  );
  if (action === 'remove') {
    list.splice(
      list.findIndex((item) => item.id === id),
      1,
    );
    delete config.secrets[id];
  } else if (action === 'verify' && kind === 'lines') {
    const line = config.lines.find((item) => item.id === id)!;
    const minute = Math.floor(Date.now() / 60000);
    check(
      config.lines.some(
        (entry) =>
          entry.url === from &&
          entry.node === nodeId() &&
          (entry.enabled || !entry.verified),
      ) &&
        [minute, minute - 1].some(
          (time) =>
            change.proof === lineProof(line, from, config.version, time),
        ),
      '线路验证无效或已过期，请重新验证',
    );
    line.verified = true;
    line.enabled = true;
  } else if (action === 'activate' && kind === 'pool') {
    check(previous?.enabled, '请先启用目标库');
    if (config.standby === id) config.standby = config.active;
    config.active = id;
  } else if (action === 'standby' && kind === 'pool') {
    check(previous?.enabled && id !== config.active, '热备须为其他启用的实例');
    config.standby = config.standby === id ? '' : id;
  } else if (action === 'test' && kind !== 'lines' && previous) {
    await testConnection(config, previous, kind);
    if (kind === 'pool') {
      const pointer = (await snapshotPointers())[poolKey(previous)];
      if (pointer)
        await verifySnapshot(config, previous, pointer).catch(() => {
          throw new InputError('快照不完整');
        });
    }
    await db.coreStorage().writeDeploymentField('errors', id, '');
    return config;
  } else if (action === 'save') {
    const url = await normalizeOrigin(change.url, kind);
    check(!list.some((item) => item.id !== id && item.url === url), '地址重复');
    const item = {
      id: previous?.id ?? randomUUID(),
      name: label(change.name),
      url,
      priority: integer(change.priority, 0, 9999),
      enabled: flag(change.enabled),
    };
    if (kind === 'lines') {
      check(known(node), '请先在目标节点打开站点');
      const old = config.lines.find((line) => line.id === id);
      const verified = !!old?.verified && old.node === node && old.url === url;
      check(!old?.enabled || verified, '请先新增并验证替代线路，或停用后换绑');
      const line = {
        ...item,
        node,
        verified,
        enabled: verified && item.enabled,
        probe: flag(change.probe),
        automatic: flag(change.automatic),
      };
      check(!line.automatic || line.probe, '自动切入需要开启测速');
      config.lines = config.lines
        .filter((entry) => entry.id !== id)
        .concat(line);
    } else {
      if (change.token) {
        check(
          typeof change.token === 'string' &&
            change.token.trim() &&
            change.token.length <= 4096,
        );
        config.secrets[item.id] = encryptToken(item.id, change.token.trim());
      } else
        check(
          previous?.url === url && config.secrets[item.id],
          '新增或更换地址时必须填写新凭证',
        );
      if (change.token || (!previous?.enabled && item.enabled))
        await testConnection(config, item, kind);
      if (kind === 'pool') {
        config.pool = config.pool
          .filter((entry) => entry.id !== id)
          .concat(item);
        if (!config.active && item.enabled) config.active = item.id;
      } else {
        check(Array.isArray(change.nodes) && change.nodes.every(known));
        config.proxies = config.proxies
          .filter((entry) => entry.id !== id)
          .concat({ ...item, nodes: change.nodes });
      }
    }
  } else throw new InputError('无效操作');
  if (current.lines.some((l) => l.enabled))
    check(
      config.lines.some((l) => l.enabled && l.verified),
      '至少保留一条已验证入口',
    );
  if (
    config.standby &&
    !config.pool.some((p) => p.id === config.standby && p.enabled)
  )
    config.standby = '';
  const active = config.pool.find((p) => p.id === config.active && p.enabled);
  check(!config.active || active, '请先切换活动库');
  if (
    current.active &&
    active &&
    (current.active !== config.active ||
      current.pool.find((p) => p.id === current.active)?.url !== active.url ||
      (kind === 'pool' &&
        id === active.id &&
        change.token &&
        !!(await snapshotPointers())[poolKey(active)]))
  ) {
    const pointer = (await snapshotPointers())[poolKey(active)];
    await verifySnapshot(config, active, pointer).catch(() => {
      throw new InputError('目标库尚无可读的完整快照');
    });
  }
  return config;
}
