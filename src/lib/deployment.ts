export type Mode = 'full' | 'lite';
export const ttlLabels = {
  finished: '电影及完结详情',
  ongoing: '连载详情',
  unknown: '其他详情',
  metadata: '豆瓣与 TMDB',
  search: '搜索结果',
  suggestions: '搜索建议',
  home: '首页推荐',
  guest: '访客首页',
  categories: '片源分类',
  lists: '分类列表',
  live: '直播频道',
  epg: '节目单',
  image: '图片',
  logo: '台标',
};
export type CacheKind = keyof typeof ttlLabels;
export const defaultTtl: Record<CacheKind, number> = {
  finished: 172800,
  ongoing: 7200,
  unknown: 21600,
  metadata: 172800,
  search: 1800,
  suggestions: 3600,
  home: 7200,
  guest: 3600,
  categories: 86400,
  lists: 7200,
  live: 43200,
  epg: 21600,
  image: 604800,
  logo: 604800,
};
export const proxyLabels = {
  image: '图片',
  logo: '台标',
  m3u8: 'M3U8 解析',
  segment: '视频分片',
  live: '直播流',
  mp4: 'MP4',
};
export type Capability = keyof typeof proxyLabels;
export interface Policy {
  allow: Record<Capability, boolean>;
  ttl: Record<CacheKind, number>;
  concurrency: number;
  cache: 'env' | 'pool' | 'redis';
}
export interface Overrides {
  allow?: Partial<Policy['allow']>;
  ttl?: Partial<Policy['ttl']>;
  concurrency?: number;
  cache?: Policy['cache'];
}
export interface Instance {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  priority: number;
}
export interface SiteLine extends Instance {
  node: string;
  probe: boolean;
  automatic: boolean;
  verified: boolean;
}
export interface Routing {
  auto: boolean;
  strategy: 'speed' | 'docker' | 'priority' | 'backup';
  samples: number;
  timeout: number;
  validMinutes: number;
  fasterMs: number;
  fasterPercent: number;
  cooldownMinutes: number;
}
export interface Deployment {
  version: number;
  executor: string;
  intervalMinutes: number;
  global: Overrides;
  overrides: Record<string, Overrides>;
  pool: Instance[];
  active: string;
  standby: string;
  proxies: (Instance & { nodes: string[] })[];
  lines: SiteLine[];
  routing: Routing;
}
export const initialDeployment: Deployment = {
  version: 0,
  executor: '',
  intervalMinutes: 60,
  global: {},
  overrides: {},
  pool: [],
  active: '',
  standby: '',
  proxies: [],
  lines: [],
  routing: {
    auto: false,
    strategy: 'speed',
    samples: 3,
    timeout: 3000,
    validMinutes: 30,
    fasterMs: 50,
    fasterPercent: 30,
    cooldownMinutes: 5,
  },
};
export interface NodeInfo {
  mode: Mode;
  seen: number;
  storage: string;
}
export function effectivePolicy(
  config: Deployment,
  id: string,
  mode: Mode,
): Policy {
  const full = mode === 'full';
  const local = config.overrides[id] ?? {};
  return {
    allow: {
      image: true,
      logo: true,
      m3u8: true,
      segment: full,
      live: full,
      mp4: full,
      ...config.global.allow,
      ...local.allow,
    },
    ttl: { ...defaultTtl, ...config.global.ttl, ...local.ttl },
    concurrency:
      local.concurrency ?? config.global.concurrency ?? (full ? 16 : 3),
    cache: local.cache ?? config.global.cache ?? 'env',
  };
}
export interface SnapshotPointer {
  version: number;
  manifest: string;
  count: number;
}
export interface TaskStatus {
  success?: number;
  failure?: string;
  cycle?: number;
}
export interface DeploymentView {
  config: Deployment;
  current: string;
  nodes: Record<string, NodeInfo>;
  snapshots: Record<string, SnapshotPointer | null>;
  errors: Record<string, string>;
  tasks: Record<string, TaskStatus>;
}
export interface PublicRoutes {
  version: number;
  routing: Routing;
  lines: (SiteLine & { mode: Mode })[];
}
