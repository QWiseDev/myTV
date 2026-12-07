import { io } from 'next/cache';
import { headers } from 'next/headers';
import { Suspense } from 'react';

import { resolveAuthenticatedUserFromCookieHeader } from '@/lib/guest-access.server';

import PageLayout from '@/components/PageLayout';

async function SiteAuthLayout({ children }: { children: React.ReactNode }) {
  await io();
  const user = await resolveAuthenticatedUserFromCookieHeader(
    (await headers()).get('cookie'),
  );
  return <PageLayout initialLoggedIn={Boolean(user)}>{children}</PageLayout>;
}

export default function SiteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={null}>
      <SiteAuthLayout>{children}</SiteAuthLayout>
    </Suspense>
  );
}
