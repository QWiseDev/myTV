import type { Metadata } from 'next';

import PlayPage from './PlayPageClient';

/**
 * 播放页标签页标题（爱奇艺式）：跟随 URL 中的剧名。
 * 集数/集名不在 URL 中，由 PlayPageClient 的客户端 effect 在详情加载与切集时接管 document.title。
 */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const params = await searchParams;
  const videoTitle = typeof params.title === 'string' ? params.title : '';
  return {
    title: videoTitle || process.env.NEXT_PUBLIC_SITE_NAME || '卡拉米影视',
  };
}

export default function PlayPageRoute() {
  return <PlayPage />;
}
