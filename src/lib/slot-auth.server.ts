import { NextRequest } from 'next/server';

import { requireUser } from '@/lib/auth';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

export interface SlotAuthResult {
  username: string | null;
  status?: number;
  error?: string;
}

/**
 * 老虎机 API 统一用户鉴权：校验签名 Cookie 与账号封禁/注销状态。
 */
export async function authenticateSlotUser(
  req: NextRequest,
): Promise<SlotAuthResult> {
  const auth = await requireUser(req);
  if (!auth.authInfo) {
    return { username: null, status: 401, error: '用户未登录' };
  }

  const guardResult = await ensureUserAccessOrResponse(
    auth.authInfo.username,
    auth.authInfo.timestamp,
  );
  if ('response' in guardResult) {
    return {
      username: null,
      status: guardResult.response.status,
      error: '账号不可用或会话已失效',
    };
  }

  return { username: auth.authInfo.username };
}
