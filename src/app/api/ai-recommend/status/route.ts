import { NextRequest, NextResponse } from 'next/server';

import { requireAiUser } from '@/lib/ai-agent/access.server';
import { markRequestScoped } from '@/lib/request-scope';

export async function GET(request: NextRequest) {
  await markRequestScoped();
  const access = await requireAiUser(request);
  if (access instanceof Response) {
    return NextResponse.json(
      { enabled: false },
      {
        status: access.status,
        headers: { 'Cache-Control': 'private, no-store' },
      },
    );
  }
  const { config } = access;
  const aiConfig = config.AIRecommendConfig;

  return NextResponse.json(
    {
      enabled: Boolean(aiConfig?.enabled && aiConfig.apiKey && aiConfig.apiUrl),
    },
    {
      headers: {
        'Cache-Control': 'private, no-store',
      },
    },
  );
}
