import { NextRequest, NextResponse } from 'next/server';

import { requireUser } from '@/lib/auth';
import { hasSpecialFeaturePermission } from '@/lib/config';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

export async function requireAiUser(request: NextRequest) {
  const auth = await requireUser(request);
  if (!auth.authInfo) return auth.response;
  const { username, timestamp } = auth.authInfo;
  const user = await ensureUserAccessOrResponse(username, timestamp);
  if ('response' in user) return user.response;
  const { config } = user.resolved;
  if (!(await hasSpecialFeaturePermission(username, 'ai-recommend', config))) {
    return NextResponse.json(
      { error: '无权使用 AI 功能，请联系管理员开通权限' },
      { status: 403 },
    );
  }
  return { username, config };
}
