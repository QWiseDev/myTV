import { NextRequest, NextResponse } from 'next/server';

import { getCachedLiveChannels } from '@/lib/live';
import { markRequestScoped } from '@/lib/request-scope';
import { requireActiveUser } from '@/lib/user-access';

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const activeUser = await requireActiveUser(request);
    if (activeUser.response) return activeUser.response;

    const { searchParams } = new URL(request.url);
    const sourceKey = searchParams.get('source');

    if (!sourceKey) {
      return NextResponse.json({ error: '缺少直播源参数' }, { status: 400 });
    }

    const channelData = await getCachedLiveChannels(sourceKey);

    if (!channelData) {
      return NextResponse.json({ error: '频道信息未找到' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      data: channelData.channels,
    });
  } catch (error) {
    return NextResponse.json({ error: '获取频道信息失败' }, { status: 500 });
  }
}
