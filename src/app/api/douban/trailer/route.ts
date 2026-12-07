import { NextResponse } from 'next/server';

import { getDoubanTrailerUrl } from '@/lib/douban-trailer.server';
import { markRequestScoped } from '@/lib/request-scope';
import { requireActiveUser } from '@/lib/user-access';

// 强制动态渲染，避免在构建时预生成
/**
 * 首页 Banner 预告片查询：?id={doubanId}
 * 返回 { videoUrl: 代理播放路径 | null }，客户端有值才挂 <video> 视频层。
 */
export async function GET(request: Request) {
  await markRequestScoped();
  const activeUser = await requireActiveUser(request);
  if (activeUser.response) return activeUser.response;

  const rawId = new URL(request.url).searchParams.get('id');
  const doubanId = Number(rawId);

  if (!rawId || !Number.isInteger(doubanId) || doubanId <= 0) {
    return NextResponse.json(
      { error: '缺少必要参数: id（豆瓣条目数字 ID）' },
      { status: 400 },
    );
  }

  try {
    // 内容只随「该片有无预告片」变化（代理路径稳定），浏览器长缓存避免刷新后重复回源；
    // 签名 URL 过期由视频代理 403/404 自愈兜底，这里不需要短缓存窗口
    const videoUrl = await getDoubanTrailerUrl(doubanId);
    return NextResponse.json(
      {
        videoUrl: videoUrl ? `/api/douban/trailer/video?id=${doubanId}` : null,
      },
      {
        headers: {
          'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
        },
      },
    );
  } catch (error) {
    console.error('[豆瓣预告片API] 查询失败:', (error as Error).message);
    return NextResponse.json(
      { videoUrl: null },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
