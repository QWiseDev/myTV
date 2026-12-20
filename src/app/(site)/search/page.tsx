import { io } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

import {
  buildPathWithQuery,
  resolveAuthenticatedUserFromCookieHeader,
} from '@/lib/guest-access.server';
import { isGuestModeEnabled } from '@/lib/guest-source';

import SearchPageClient from './SearchPageClient';

async function SearchPageContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await io();
  const [headerList, params] = await Promise.all([headers(), searchParams]);
  const user = await resolveAuthenticatedUserFromCookieHeader(
    headerList.get('cookie'),
  );

  // 未登录（或登录态失效/被封禁/已吊销）且管理页关闭「访客访问」时，重定向到登录页（回跳保留搜索词）
  if (!user && !(await isGuestModeEnabled())) {
    redirect(
      `/login?redirect=${encodeURIComponent(buildPathWithQuery('/search', params))}`,
    );
  }

  return <SearchPageClient initialLoggedIn={Boolean(user)} />;
}

export default function SearchPageRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={null}>
      <SearchPageContent searchParams={searchParams} />
    </Suspense>
  );
}
