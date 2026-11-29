import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import {
  buildPathWithQuery,
  shouldRedirectGuestToLogin,
} from '@/lib/guest-access.server';

import SearchPageClient from './SearchPageClient';

export const dynamic = 'force-dynamic';

export default async function SearchPageRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [headerList, params] = await Promise.all([headers(), searchParams]);

  // 未登录（或登录态失效/被封禁/已吊销）且管理页关闭「访客访问」时，重定向到登录页（回跳保留搜索词）
  if (await shouldRedirectGuestToLogin(headerList.get('cookie'))) {
    redirect(
      `/login?redirect=${encodeURIComponent(buildPathWithQuery('/search', params))}`,
    );
  }

  return <SearchPageClient />;
}
