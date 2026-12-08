import { io } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

import { canAccessAdultModule } from '@/lib/config';
import {
  buildPathWithQuery,
  resolveAuthenticatedUserFromCookieHeader,
} from '@/lib/guest-access.server';
import { isGuestModeEnabled } from '@/lib/guest-source';

import SourceBrowserPageClient from './SourceBrowserPageClient';

async function SourceBrowserContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await io();
  const [headerList, params] = await Promise.all([headers(), searchParams]);
  const user = await resolveAuthenticatedUserFromCookieHeader(
    headerList.get('cookie'),
  );
  const group = Array.isArray(params.group) ? params.group[0] : params.group;
  const path = buildPathWithQuery('/source-browser', params);
  if (!user && (group === 'adult' || !(await isGuestModeEnabled()))) {
    redirect(`/login?redirect=${encodeURIComponent(path)}`);
  }
  // 黄果模块按用户组授权：已登录但未授权成人源时引导回常规片源库
  if (
    user &&
    group === 'adult' &&
    !(await canAccessAdultModule(user.username))
  ) {
    redirect('/source-browser');
  }

  return <SourceBrowserPageClient key={path} />;
}

export default function SourceBrowserPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={null}>
      <SourceBrowserContent searchParams={searchParams} />
    </Suspense>
  );
}
