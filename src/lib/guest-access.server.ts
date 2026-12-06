import type { NextRequest } from 'next/server';
import * as React from 'react';

import {
  type AuthInfo,
  getAuthInfoFromCookie,
  getAuthInfoFromCookieHeader,
  verifyAuthInfo,
} from '@/lib/auth';
import { isGuestModeEnabled } from '@/lib/guest-source';
import {
  resolveUserAccess,
  SessionRevokedError,
  UserBannedError,
  UserNotFoundError,
} from '@/lib/user-access';

async function resolveAuthenticatedUserFromAuthInfo(
  authInfo: AuthInfo | null,
): Promise<{ username: string } | null> {
  if (!authInfo) {
    return null;
  }

  const verified = await verifyAuthInfo(authInfo, process.env.PASSWORD);
  if (!verified) {
    return null;
  }

  try {
    await resolveUserAccess(verified.username, verified.timestamp);
  } catch (error) {
    if (
      error instanceof UserNotFoundError ||
      error instanceof UserBannedError ||
      error instanceof SessionRevokedError
    ) {
      return null;
    }
    console.warn('SSR 校验用户状态异常，沿用签名结果:', error);
  }

  return { username: verified.username };
}

const withRequestCache: <Args extends unknown[], R>(
  fn: (...args: Args) => R,
) => (...args: Args) => R =
  typeof React.cache === 'function' ? React.cache : (fn) => fn;

const resolveAuthenticatedUserFromCookieHeaderCached = withRequestCache(
  async (cookieHeader: string | null): Promise<{ username: string } | null> =>
    resolveAuthenticatedUserFromAuthInfo(
      getAuthInfoFromCookieHeader(cookieHeader),
    ),
);

/**
 * SSR 判断登录态：
 * 1. 解析 user_auth（或旧名 auth）cookie 并严格验证 HMAC 签名与有效期；
 * 2. 联动 resolveUserAccess 检查用户是否已删除、封禁或改密吊销；
 * 3. 通过 React cache() 实现单次 RSC 请求内去重（SiteLayout 与 page 共用结果）；
 * 伪造、篡改、过期、封禁或吊销会话一律按访客处理。
 */
export async function resolveAuthenticatedUserFromCookieHeader(
  cookieHeader: string | null,
): Promise<{ username: string } | null> {
  return resolveAuthenticatedUserFromCookieHeaderCached(cookieHeader);
}

/**
 * API 路由访客感知鉴权：解析并验签登录 Cookie，同时联动 resolveUserAccess
 * 检查账号是否已删除、被封禁或改密吊销；失效会话一律按访客（null）处理。
 */
export async function resolveActiveRequestUser(
  request: Request | NextRequest,
): Promise<{ username: string } | null> {
  const authInfo =
    'cookies' in request && request.cookies
      ? getAuthInfoFromCookie(request as NextRequest)
      : getAuthInfoFromCookieHeader(request.headers.get('cookie'));
  return resolveAuthenticatedUserFromAuthInfo(authInfo);
}

/**
 * 访客页面 SSR 守卫：未登录（或登录态已失效/被封禁/已吊销）且管理页已关闭
 * 「访客访问」时返回 true，页面应重定向到登录页。
 */
export async function shouldRedirectGuestToLogin(
  cookieHeader: string | null,
): Promise<boolean> {
  const authenticatedUser =
    await resolveAuthenticatedUserFromCookieHeader(cookieHeader);
  if (authenticatedUser) {
    return false;
  }
  const guestModeEnabled = await isGuestModeEnabled();
  return !guestModeEnabled;
}

/**
 * 拼接路径与查询串（App Router searchParams 还原），
 * 供登录页 redirect 参数保留完整地址，登录成功后可回到原页面。
 */
export function buildPathWithQuery(
  pathname: string,
  params: Record<string, string | string[] | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      value.forEach((item) => search.append(key, item));
    } else {
      search.append(key, value);
    }
  }
  const queryString = search.toString();
  return queryString ? `${pathname}?${queryString}` : pathname;
}
