import type { Metadata } from 'next';
import { io } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

import {
  buildPathWithQuery,
  shouldRedirectGuestToLogin,
} from '@/lib/guest-access.server';

import PlayPage from '@/app/play/PlayPageClient';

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

async function PlayPageContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await io();
  const [headerList, params] = await Promise.all([headers(), searchParams]);

  // 未登录（或登录态失效/被封禁/已吊销）且管理页关闭「访客访问」时，重定向到登录页（回跳保留完整查询）
  if (await shouldRedirectGuestToLogin(headerList.get('cookie'))) {
    redirect(
      `/login?redirect=${encodeURIComponent(buildPathWithQuery('/play', params))}`,
    );
  }

  return <PlayPage />;
}

export default function PlayPageRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={null}>
      <PlayPageContent searchParams={searchParams} />
    </Suspense>
  );
}
