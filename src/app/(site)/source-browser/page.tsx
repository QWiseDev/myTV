import { io } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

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
