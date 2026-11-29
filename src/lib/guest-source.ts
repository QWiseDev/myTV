import { NextRequest, NextResponse } from 'next/server';

import {
  type ApiSite,
  getAdultApiSites,
  getAvailableApiSites,
} from '@/lib/config';

import { consumeRateLimit, getClientIp } from './rate-limit';

/**
 * 访客模式限定源集合：未登录用户仅允许浏览与播放这些源（顺序即优先级）。
 * 默认四个精选综合源，可用环境变量 GUEST_SOURCE_KEYS（逗号分隔）覆盖。
 */
export const GUEST_SOURCE_KEYS: string[] = (
  process.env.GUEST_SOURCE_KEYS ||
  'mtzy.me,iqiyizyapi.com,bfzy.tv,xinlangapi.com'
)
  .split(',')
  .map((key) => key.trim())
  .filter(Boolean);

/** 查询全部可用访客源（须未禁用），按配置顺序返回 */
export async function getGuestSources(): Promise<ApiSite[]> {
  const sites = await getAvailableApiSites();
  return GUEST_SOURCE_KEYS.map((key) =>
    sites.find((site) => site.key === key),
  ).filter((site): site is ApiSite => Boolean(site));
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
export function checkGuestRateLimit(
  request: NextRequest,
  bucket: string,
): NextResponse | null {
  const result = consumeRateLimit(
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
