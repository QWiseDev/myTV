import { NextRequest, NextResponse } from 'next/server';

import {
  type ApiSite,
  getAdultApiSites,
  getAvailableApiSites,
  getConfig,
} from '@/lib/config';

import { getClientIp } from './rate-limit';
import { checkSharedRateLimit } from './rate-limit.server';

/**
 * 访客模式限定源集合的默认值：未登录用户仅允许浏览与播放这些源（顺序即优先级）。
 * 管理页「访客模式」可覆盖此集合（AdminConfig.GuestConfig.sources），
 * 未配置时回退到环境变量 GUEST_SOURCE_KEYS（逗号分隔）或内置四个精选综合源。
 */
export const GUEST_SOURCE_KEYS: string[] = (
  process.env.GUEST_SOURCE_KEYS ||
  'mtzy.me,iqiyizyapi.com,bfzy.tv,xinlangapi.com'
)
  .split(',')
  .map((key) => key.trim())
  .filter(Boolean);

export interface GuestConfig {
  enabled: boolean;
  sources: string[];
}

const GUEST_CONFIG_DEFAULT: GuestConfig = {
  enabled: true,
  sources: [],
};

/**
 * 读取管理页「访客模式」配置（带默认值）：
 * enabled 缺省视为 true、sources 为空回退默认集合，保证旧配置行为不变；
 * 配置读取失败时按开启处理，避免数据库抖动导致全站访客被锁死。
 */
export async function getGuestConfig(): Promise<GuestConfig> {
  try {
    const config = await getConfig();
    const cfg = config.GuestConfig;
    return {
      enabled: cfg?.enabled !== false,
      sources: Array.isArray(cfg?.sources)
        ? cfg.sources.filter((key) => typeof key === 'string' && key.trim())
        : [],
    };
  } catch (e) {
    console.error('[GUEST] 读取访客配置失败，按默认开启处理:', e);
    return { ...GUEST_CONFIG_DEFAULT, sources: [] };
  }
}

/** 访客访问是否开启（管理页可关闭；关闭后未登录用户一律引导登录） */
export async function isGuestModeEnabled(): Promise<boolean> {
  return (await getGuestConfig()).enabled;
}

/** 查询全部可用访客源（须未禁用），按管理页配置（顺序=优先级）或默认集合返回 */
export async function getGuestSources(): Promise<ApiSite[]> {
  const guestConfig = await getGuestConfig();
  if (!guestConfig.enabled) return [];

  const keys =
    guestConfig.sources.length > 0 ? guestConfig.sources : GUEST_SOURCE_KEYS;
  const sites = await getAvailableApiSites();
  return keys
    .map((key) => sites.find((site) => site.key === key))
    .filter((site): site is ApiSite => Boolean(site));
}

/** 查询首个可用访客源（优先级最高者） */
export async function getPrimaryGuestSource(): Promise<ApiSite | null> {
  const [first] = await getGuestSources();
  return first ?? null;
}

export interface ResolvedAllowedSource {
  site: ApiSite;
  isAdult: boolean;
}

/**
 * 判断请求中的 source 是否允许被该用户访问，并标明是否属于成人源（黄果模块）：
 * 登录用户走原有 getAvailableApiSites(username) 过滤，成人源对登录用户同样开放；
 * 访客仅限访客源集合内的源。
 */
export async function resolveAllowedSourceForRequest(
  username: string | null,
  sourceKey: string | undefined,
): Promise<ResolvedAllowedSource | null> {
  if (!sourceKey) return null;

  if (username) {
    const sites = await getAvailableApiSites(username);
    const site = sites.find((s) => s.key === sourceKey);
    if (site) return { site, isAdult: false };

    // 常规源未命中时，登录用户可访问成人源（黄果模块）
    const adultSites = await getAdultApiSites(username);
    const adultSite = adultSites.find((s) => s.key === sourceKey);
    return adultSite ? { site: adultSite, isAdult: true } : null;
  }

  const guestSources = await getGuestSources();
  const guestSite = guestSources.find((s) => s.key === sourceKey);
  return guestSite ? { site: guestSite, isAdult: false } : null;
}

/**
 * 判断请求中的 source 是否允许被该用户访问（仅返回站点信息）。
 */
export async function isSourceAllowedForRequest(
  username: string | null,
  sourceKey: string | undefined,
): Promise<ApiSite | null> {
  const resolved = await resolveAllowedSourceForRequest(username, sourceKey);
  return resolved?.site || null;
}

// 访客匿名请求限速：每 IP 每 bucket 每分钟 60 次
const GUEST_RATE_LIMIT = 60;
const GUEST_RATE_WINDOW_MS = 60 * 1000;

/** 访客匿名请求限速检查；超限返回 429 响应，否则返回 null 放行 */
export async function checkGuestRateLimit(
  request: NextRequest,
  bucket: string,
): Promise<NextResponse | null> {
  const result = await checkSharedRateLimit(
    `guest:${bucket}:${getClientIp(request)}`,
    GUEST_RATE_LIMIT,
    GUEST_RATE_WINDOW_MS,
  );
  if (result.allowed) return null;
  return NextResponse.json(
    { error: '请求过于频繁，请稍后再试' },
    {
      status: 429,
      headers: { 'Retry-After': String(result.retryAfterSeconds) },
    },
  );
}

/**
 * 访客访问守卫：访客模式下放行（返回 null）；
 * 访客模式已关闭时，未登录请求返回 401（页面刷新由 SSR 守卫跳登录，页内接口供客户端按需提示或引导登录）。
 * 登录用户始终放行。
 */
export async function requireGuestAccessOrResponse(
  username: string | null | undefined,
): Promise<NextResponse | null> {
  if (username) return null;
  if (await isGuestModeEnabled()) return null;
  return NextResponse.json(
    { error: '访客访问已关闭，请登录后使用' },
    { status: 401, headers: { 'Cache-Control': 'no-store' } },
  );
}
