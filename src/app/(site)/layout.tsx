import { headers } from 'next/headers';

import { resolveAuthenticatedUserFromCookieHeader } from '@/lib/guest-access.server';

import PageLayout from '@/components/PageLayout';

export default async function SiteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await resolveAuthenticatedUserFromCookieHeader(
    (await headers()).get('cookie'),
  );
  return <PageLayout initialLoggedIn={Boolean(user)}>{children}</PageLayout>;
}
