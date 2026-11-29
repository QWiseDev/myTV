import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { shouldRedirectGuestToLogin } from '@/lib/guest-access.server';

import HistoryPageClient from './HistoryPageClient';

export const dynamic = 'force-dynamic';

export default async function HistoryPageRoute() {
  const headerList = await headers();

  // 未登录（或登录态失效/被封禁/已吊销）且管理页关闭「访客访问」时，重定向到登录页
  if (await shouldRedirectGuestToLogin(headerList.get('cookie'))) {
    redirect('/login?redirect=%2Fhistory');
  }

  return <HistoryPageClient />;
}
