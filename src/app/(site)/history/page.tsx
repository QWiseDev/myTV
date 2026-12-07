import { io } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

import { shouldRedirectGuestToLogin } from '@/lib/guest-access.server';

import HistoryPageClient from './HistoryPageClient';

async function HistoryPageContent() {
  await io();
  const headerList = await headers();

  // 未登录（或登录态失效/被封禁/已吊销）且管理页关闭「访客访问」时，重定向到登录页
  if (await shouldRedirectGuestToLogin(headerList.get('cookie'))) {
    redirect('/login?redirect=%2Fhistory');
  }

  return <HistoryPageClient />;
}

export default function HistoryPageRoute() {
  return (
    <Suspense fallback={null}>
      <HistoryPageContent />
    </Suspense>
  );
}
