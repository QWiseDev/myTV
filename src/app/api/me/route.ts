import { NextRequest, NextResponse } from 'next/server';

import {
  clearAuthCookiesOnResponse,
  hasAuthCookie,
  requireUser,
} from '@/lib/auth';
import { markRequestScoped } from '@/lib/request-scope';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

/**
 * 返回当前已验签会话的非敏感身份信息，供前端在不读取 HttpOnly 会话 Cookie 的情况下校验登录态。
 */
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const auth = await requireUser(request);
  if (!auth.authInfo) {
    const response = NextResponse.json(
      { authenticated: false },
      { headers: NO_STORE_HEADERS },
    );
    return hasAuthCookie(request)
      ? clearAuthCookiesOnResponse(response, request)
      : response;
  }

  const guardResult = await ensureUserAccessOrResponse(
    auth.authInfo.username,
    auth.authInfo.timestamp,
  );
  if ('response' in guardResult) {
    const response = NextResponse.json(
      { authenticated: false },
      { headers: NO_STORE_HEADERS },
    );
    return clearAuthCookiesOnResponse(response, request);
  }

  return NextResponse.json(
    {
      authenticated: true,
      username: auth.authInfo.username,
      role: guardResult.resolved.role,
      timestamp: auth.authInfo.timestamp,
    },
    { headers: NO_STORE_HEADERS },
  );
}
