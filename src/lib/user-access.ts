import { NextRequest, NextResponse } from 'next/server';

import type { AdminConfig } from '@/lib/admin.types';
import {
  type AuthInfoWithUsername,
  getAuthInfoFromCookie,
  getAuthInfoFromCookieHeader,
  verifyAuthInfo,
} from '@/lib/auth';
import { clearConfigCache, getConfig } from '@/lib/config';
import { db } from '@/lib/db';

export type UserRole = 'owner' | 'admin' | 'user';

export class UserNotFoundError extends Error {
  constructor(message = '用户不存在') {
    super(message);
    this.name = 'UserNotFoundError';
  }
}

export class UserBannedError extends Error {
  constructor(message = '用户已被封禁') {
    super(message);
    this.name = 'UserBannedError';
  }
}

export class SessionRevokedError extends Error {
  constructor(message = '登录状态已失效，请重新登录') {
    super(message);
    this.name = 'SessionRevokedError';
  }
}

export interface ResolvedUser {
  role: UserRole;
  config: AdminConfig;
  user?: AdminConfig['UserConfig']['Users'][number];
}

export async function resolveUserAccess(
  username: string,
  authTimestamp?: number,
): Promise<ResolvedUser> {
  let config = await getConfig();

  if (username === process.env.USERNAME) {
    return { role: 'owner', config };
  }

  let user = config.UserConfig.Users.find((u) => u.username === username);

  if (!user) {
    try {
      const exists = await db.checkUserExist(username);
      if (!exists) {
        throw new UserNotFoundError();
      }

      clearConfigCache();
      config = await getConfig();
      user = config.UserConfig.Users.find((u) => u.username === username);
    } catch (error) {
      if (error instanceof UserNotFoundError) {
        throw error;
      }
      console.warn('resolveUserAccess: 检查用户存在失败', error);
      throw error;
    }
  }

  if (!user) {
    return { role: 'user', config };
  }

  if (user.banned) {
    throw new UserBannedError();
  }

  if (
    typeof authTimestamp === 'number' &&
    typeof user.tokenInvalidBefore === 'number' &&
    authTimestamp < user.tokenInvalidBefore
  ) {
    throw new SessionRevokedError();
  }

  return { role: (user.role as UserRole) || 'user', config, user };
}

type GuardResult = { response: NextResponse } | { resolved: ResolvedUser };

export async function ensureUserAccessOrResponse(
  username: string,
  authTimestamp?: number,
): Promise<GuardResult> {
  try {
    const resolved = await resolveUserAccess(username, authTimestamp);
    return { resolved };
  } catch (error) {
    if (error instanceof UserNotFoundError) {
      return {
        response: NextResponse.json({ error: '用户不存在' }, { status: 401 }),
      };
    }
    if (error instanceof UserBannedError) {
      return {
        response: NextResponse.json({ error: '用户已被封禁' }, { status: 401 }),
      };
    }
    if (error instanceof SessionRevokedError) {
      return {
        response: NextResponse.json(
          { error: '登录状态已失效，请重新登录' },
          { status: 401 },
        ),
      };
    }
    console.error('ensureUserAccessOrResponse: 未预期错误', error);
    return {
      response: NextResponse.json(
        { error: 'Internal Server Error' },
        { status: 500 },
      ),
    };
  }
}

type ActiveUserResult =
  | {
      authInfo: AuthInfoWithUsername;
      resolved: ResolvedUser;
      response?: undefined;
    }
  | { authInfo?: undefined; resolved?: undefined; response: NextResponse };

/**
 * 统一的已登录用户 + 活跃态守卫：兼容 NextRequest 与标准 Request，
 * 同时校验签名/有效期、用户存在性、封禁状态与改密吊销时间戳。
 */
export async function requireActiveUser(
  request: Request | NextRequest,
): Promise<ActiveUserResult> {
  const authInfo =
    'cookies' in request && typeof request.cookies?.get === 'function'
      ? getAuthInfoFromCookie(request as NextRequest)
      : getAuthInfoFromCookieHeader(request.headers.get('cookie'));

  const verified = await verifyAuthInfo(authInfo, process.env.PASSWORD);
  if (!verified || !authInfo) {
    return {
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  const guardResult = await ensureUserAccessOrResponse(
    verified.username,
    verified.timestamp,
  );
  if ('response' in guardResult) {
    return { response: guardResult.response };
  }

  return {
    authInfo: {
      ...authInfo,
      username: verified.username,
      timestamp: verified.timestamp,
    },
    resolved: guardResult.resolved,
  };
}
